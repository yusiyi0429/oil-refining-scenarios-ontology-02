"""Process calculations. Each is a pure function: inputs -> (new objects, CalculationRun).

No kinetics and no rigorous separation: the cut is ideal (whole species by normal boiling point),
HDS applies an illustrative conversion per rule and the blend mixes by mass. Masses are kg on a
100 kg crude basis.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from .model import CalculationRun, Composition, Cut, CutScheme, Entry, PropertyValue, ReactionRule, Species


@dataclass(frozen=True)
class RunContext:
    version: int
    started_at: str
    agent: str
    code_version: str


def comp_id(stream: str, version: int) -> str:
    return f"comp-{stream}-v{version}"


def calc_obs_id(stream: str, prop: str, version: int) -> str:
    return f"obs-{stream}-{prop}-calc-v{version}"


def in_cut(tb: float, cut: Cut) -> bool:
    return (cut.cut_start is None or tb >= cut.cut_start) and (cut.cut_end is None or tb < cut.cut_end)


def sulfur_wt_pct(fractions: Mapping[str, float], species: Mapping[str, Species]) -> float:
    total = sum(fractions.values())
    return 100.0 * sum(w * species[s].sulfur_mass_fraction for s, w in fractions.items()) / total


def make_composition(stream: str, masses: Mapping[str, float], ctx: RunContext, run_id: str | None) -> Composition:
    total = sum(masses.values())
    entries = tuple(Entry(s, m / total) for s, m in sorted(masses.items()) if m > 0)
    return Composition(
        id=comp_id(stream, ctx.version), stream=stream, version=ctx.version, entries=entries, basis_mass_kg=total,
        was_revision_of=comp_id(stream, ctx.version - 1) if ctx.version > 1 else None, generated_by=run_id,
    )


def _calc(stream: str, prop: str, short: str, value: float, run_id: str, ctx: RunContext) -> PropertyValue:
    return PropertyValue(id=calc_obs_id(stream, short, ctx.version), subject=stream, property=prop, value=value,
                         unit="PERCENT", origin="calculated", run=run_id)


def _run(run_id: str, kind: str, used: Sequence[str], generated: Sequence[object], ctx: RunContext) -> CalculationRun:
    return CalculationRun(id=run_id, kind=kind, used=tuple(used),  # type: ignore[arg-type]
                          generated=tuple(o.id for o in generated), started_at=ctx.started_at,  # type: ignore[attr-defined]
                          agent=ctx.agent, code_version=ctx.code_version)


def cut(crude: Composition, scheme: CutScheme, species: Mapping[str, Species], tb: Mapping[str, float],
        ctx: RunContext) -> tuple[list[object], CalculationRun]:
    """Ideal cut: each species goes whole to the cut its normal boiling point falls in, [start, end)."""
    run_id = f"run-cut-v{ctx.version}"
    objects: list[object] = []
    for c in scheme.cuts:
        masses = {e.species: e.mass_fraction * crude.basis_mass_kg for e in crude.entries if in_cut(tb[e.species], c)}
        if not masses:
            raise ValueError(f"cut {c.fraction_type} is empty")
        comp = make_composition(c.fraction_type, masses, ctx, run_id)
        objects += [
            comp,
            _calc(c.fraction_type, "yield", "yield", 100.0 * comp.basis_mass_kg / crude.basis_mass_kg, run_id, ctx),
            _calc(c.fraction_type, "sulfur_content", "S", sulfur_wt_pct(comp.fractions(), species), run_id, ctx),
        ]
    assigned = sum(len(o.entries) for o in objects if isinstance(o, Composition))
    if assigned != len(crude.entries):
        raise ValueError("cut scheme does not cover every species exactly once")
    return objects, _run(run_id, "cut", [crude.id, scheme.id], objects, ctx)


def rule_for(sp: Species, rules: Sequence[ReactionRule]) -> ReactionRule:
    """A rule that names the species wins over its series rule."""
    by_target = {r.applies_to: r for r in rules}
    rule = by_target.get(sp.id) or by_target.get(sp.series or "")
    if rule is None:
        raise ValueError(f"no HDS rule for sulfur species {sp.id}")
    return rule


def hds(feed: Composition, rules: Sequence[ReactionRule], species: Mapping[str, Species],
        product_of: Mapping[str, str], basis_mass_kg: float, ctx: RunContext) -> tuple[list[object], CalculationRun]:
    """Illustrative direct desulfurization: r_i = X_i * n_i; products by stoichiometry; H2 consumed = nu * r_i."""
    run_id = f"run-hds-v{ctx.version}"
    m_h2 = species["dihydrogen"].molar_mass
    m_h2s = species["hydrogen-sulfide"].molar_mass
    out: dict[str, float] = {}
    h2 = h2s = 0.0
    for e in feed.entries:
        sp = species[e.species]
        mass = e.mass_fraction * feed.basis_mass_kg
        if sp.sulfur_mass_fraction == 0:
            out[sp.id] = out.get(sp.id, 0.0) + mass
            continue
        rule = rule_for(sp, rules)
        reacted = rule.conversion * mass / sp.molar_mass  # kmol
        prod = species[product_of[sp.id]]
        out[sp.id] = out.get(sp.id, 0.0) + mass - reacted * sp.molar_mass
        out[prod.id] = out.get(prod.id, 0.0) + reacted * prod.molar_mass
        h2 += rule.h2_nu * reacted * m_h2
        h2s += reacted * m_h2s
    treated = make_composition("treated_diesel", out, ctx, run_id)
    objects: list[object] = [
        treated,
        make_composition("hydrogen", {"dihydrogen": h2}, ctx, run_id),
        make_composition("h2s", {"hydrogen-sulfide": h2s}, ctx, run_id),
        _calc("treated_diesel", "yield", "yield", 100.0 * treated.basis_mass_kg / basis_mass_kg, run_id, ctx),
        _calc("treated_diesel", "sulfur_content", "S", sulfur_wt_pct(treated.fractions(), species), run_id, ctx),
        *sulfur_removed(feed, treated, species, run_id, ctx),
    ]
    used = [feed.id, *sorted(r.id for r in rules)]
    return objects, _run(run_id, "hds", used, objects, ctx)


def sulfur_removed(feed: Composition, product: Composition, species: Mapping[str, Species], run_id: str,
                   ctx: RunContext) -> list[PropertyValue]:
    """CQ3: align feed and product compositions by species and subtract sulfur mass.

    Value = sulfur removed from that species, as % of the feed's total sulfur.
    """
    def s_mass(comp: Composition) -> dict[str, float]:
        return {e.species: e.mass_fraction * comp.basis_mass_kg * species[e.species].sulfur_mass_fraction
                for e in comp.entries if species[e.species].sulfur_mass_fraction > 0}

    before, after = s_mass(feed), s_mass(product)
    total = sum(before.values())
    return [
        PropertyValue(id=f"obs-{sid}-Sremoved-v{ctx.version}", subject=sid, property="sulfur_removed",
                      value=100.0 * (before[sid] - after.get(sid, 0.0)) / total, unit="PERCENT",
                      origin="calculated", run=run_id)
        for sid in sorted(before)
    ]


def blend(inlets: Sequence[Composition], species: Mapping[str, Species],
          ctx: RunContext) -> tuple[list[object], CalculationRun]:
    """Mix by mass: each species' mass in the product is its mass summed over the inlets.

    Sulfur mass adds too, so the product's sulfur is S = sum(m_j * S_j) / sum(m_j) without a blending index.
    The first inlet is the one whose version the run follows (contract §2).
    """
    run_id = f"run-blend-v{ctx.version}"
    masses: dict[str, float] = {}
    for comp in inlets:
        for e in comp.entries:
            masses[e.species] = masses.get(e.species, 0.0) + e.mass_fraction * comp.basis_mass_kg
    product = make_composition("blended_diesel", masses, ctx, run_id)
    objects: list[object] = [
        product,
        _calc("blended_diesel", "sulfur_content", "S", sulfur_wt_pct(product.fractions(), species), run_id, ctx),
    ]
    return objects, _run(run_id, "blend", [c.id for c in inlets], objects, ctx)


def correct(crude: Composition, scheme: CutScheme, species: Mapping[str, Species], tb: Mapping[str, float],
            measured: PropertyValue, calculated: PropertyValue, ctx: RunContext) -> tuple[list[object], CalculationRun]:
    """Scale the sulfur species boiling in the measured fraction so its calculated sulfur equals the
    measurement, then renormalize the crude. Ratios inside the fraction do not depend on the renormalization,
    so k = m*H / (s - m*Ssp) is exact."""
    (c,) = [c for c in scheme.cuts if c.fraction_type == measured.subject]
    w = crude.fractions()
    members = [s for s in w if in_cut(tb[s], c)]
    sulfur = [s for s in members if species[s].sulfur_mass_fraction > 0]
    target = measured.value / 100.0
    hydrocarbons = sum(w[s] for s in members if s not in sulfur)
    s_species = sum(w[s] for s in sulfur)
    s_mass = sum(w[s] * species[s].sulfur_mass_fraction for s in sulfur)
    k = target * hydrocarbons / (s_mass - target * s_species)
    masses = {s: v * (k if s in sulfur else 1.0) * crude.basis_mass_kg for s, v in w.items()}
    total = sum(masses.values())
    run_id = f"run-correct-v{ctx.version}"
    revised = make_composition("crude", {s: m * crude.basis_mass_kg / total for s, m in masses.items()}, ctx, run_id)
    return [revised], _run(run_id, "correction", [crude.id, scheme.id, measured.id, calculated.id], [revised], ctx)
