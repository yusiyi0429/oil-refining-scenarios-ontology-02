"""Load the hand-written inputs (config/*.yaml) into typed values. This is the only place raw YAML is read."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path

import yaml

from .model import Cut, CutScheme, Entry, MethodEdition, ObservableProperty, Product, ReactionRule

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class MeasurementPlan:
    lab: str
    noise_fraction_of_tolerance: float
    diesel_sulfur_relative_bias: float
    tbp_procedure: str
    tbp_date: str
    sulfur_procedure: str
    sulfur_date: str
    historical_procedure: str
    historical_date: str


@dataclass(frozen=True)
class Blendstock:
    """The bought-in low-sulfur diesel blendstock: kg per 100 kg crude processed, outside the crude basis."""
    basis_mass_kg: float
    entries: tuple[Entry, ...]  # sorted by species id; mass fractions sum to 1


@dataclass(frozen=True)
class Config:
    namespace: str
    seed: int
    basis_mass_kg: float
    generated_at: str
    agent: str
    sample: dict[str, str]
    curve_shape: float
    curve_scale: float
    series_shares: dict[str, float]
    target_total_sulfur_wt_pct: float
    cut_scheme: CutScheme
    reaction_rules: tuple[ReactionRule, ...]
    blendstock: Blendstock
    properties: tuple[ObservableProperty, ...]
    measurements: MeasurementPlan
    run_started_at: dict[str, str]
    method_editions: tuple[MethodEdition, ...]

    def tolerance(self, prop: str) -> float:
        (p,) = [p for p in self.properties if p.id == prop]
        assert p.comparison_tolerance is not None, prop
        return p.comparison_tolerance


def load_config(path: Path = ROOT / "config" / "crude_C01.yaml",
                editions_path: Path = ROOT / "config" / "method_editions.yaml") -> Config:
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    eds = yaml.safe_load(editions_path.read_text(encoding="utf-8"))["method_editions"]
    cs = raw["cut_scheme"]
    m = raw["measurements"]
    return Config(
        namespace=raw["namespace"],
        seed=int(raw["seed"]),
        basis_mass_kg=float(raw["basis_mass_kg"]),
        generated_at=raw["generated_at"],
        agent=raw["agent"],
        sample={k: str(v) for k, v in raw["sample"].items()},
        curve_shape=float(raw["carbon_number_curve"]["shape"]),
        curve_scale=float(raw["carbon_number_curve"]["scale"]),
        series_shares={k: float(v) for k, v in raw["series_shares"].items()},
        target_total_sulfur_wt_pct=float(raw["target_total_sulfur_wt_pct"]),
        cut_scheme=CutScheme(
            id=cs["id"], version=int(cs["version"]), illustrative=bool(cs["illustrative"]),
            cuts=tuple(Cut(c["fraction_type"], _opt_float(c["cut_start"]), _opt_float(c["cut_end"]))
                       for c in cs["cuts"]),
        ),
        reaction_rules=tuple(
            ReactionRule(
                id=r["id"], version=int(r["version"]), applies_to=r["applies_to"], reactant=r["reactant"],
                products=tuple(Product(species=p, nu=1) for p in r["products"]),
                h2_nu=int(r["h2_nu"]), conversion=float(r["conversion"]),
            )
            for r in raw["reaction_rules"]
        ),
        blendstock=_blendstock(raw["blendstock"]),
        properties=tuple(
            ObservableProperty(id=k, label=v["label"], unit=v["unit"],
                               comparison_tolerance=_opt_float(v.get("comparison_tolerance")))
            for k, v in raw["properties"].items()
        ),
        measurements=MeasurementPlan(
            lab=m["lab"],
            noise_fraction_of_tolerance=float(m["noise_fraction_of_tolerance"]),
            diesel_sulfur_relative_bias=float(m["diesel_sulfur_relative_bias"]),
            tbp_procedure=m["tbp"]["procedure"], tbp_date=str(m["tbp"]["date"]),
            sulfur_procedure=m["sulfur"]["procedure"], sulfur_date=str(m["sulfur"]["date"]),
            historical_procedure=m["historical_crude_sulfur"]["procedure"],
            historical_date=str(m["historical_crude_sulfur"]["date"]),
        ),
        run_started_at={k: str(v) for k, v in raw["runs"].items()},
        method_editions=tuple(
            MethodEdition(id=e["id"], label=e["label"], status=e["status"], source=e["source"],
                          supersedes=e.get("supersedes"))
            for e in eds
        ),
    )


def _blendstock(raw: dict) -> Blendstock:
    fractions = {str(k): float(v) for k, v in raw["composition"].items()}
    if any(w <= 0 for w in fractions.values()) or abs(sum(fractions.values()) - 1.0) > 1e-9:
        raise ValueError(f"blendstock mass fractions must be positive and sum to 1, got {sum(fractions.values())}")
    return Blendstock(basis_mass_kg=float(raw["basis_mass_kg"]),
                      entries=tuple(Entry(s, w) for s, w in sorted(fractions.items())))


def _opt_float(v: object) -> float | None:
    return None if v is None else float(v)  # type: ignore[arg-type]


def code_version() -> str:
    try:
        out = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True,
                             text=True, check=True)
        return out.stdout.strip() or "dev"
    except (OSError, subprocess.CalledProcessError):
        return "dev"
