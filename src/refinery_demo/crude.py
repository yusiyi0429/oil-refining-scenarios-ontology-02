"""Synthetic crude C-01: composition v1 and synthetic lab measurements. All numbers are made up."""

from __future__ import annotations

import math
import random
from collections.abc import Mapping

from .calc import comp_id
from .config import Config
from .model import Composition, Entry, PropertyValue
from .species import Library

FRACTIONS = ("naphtha", "diesel", "atm_residue")


def crude_composition_v1(cfg: Config, lib: Library) -> Composition:
    """Carbon-number curve x series share, sulfur series scaled to the target total sulfur, normalized to 1."""
    def curve(n: int) -> float:
        return n ** cfg.curve_shape * math.exp(-n / cfg.curve_scale)

    w: dict[str, float] = {}
    for series, share in cfg.series_shares.items():
        cells = lib.crude_cells[series]
        norm = sum(curve(n) for n, _ in cells)
        for n, sid in cells:
            w[sid] = share * curve(n) / norm
    sf = {s: lib.species[s].sulfur_mass_fraction for s in w}
    sulfur = [s for s in w if sf[s] > 0]
    target = cfg.target_total_sulfur_wt_pct / 100.0
    hydrocarbons = sum(v for s, v in w.items() if sf[s] == 0)
    k = target * hydrocarbons / (sum(w[s] * sf[s] for s in sulfur) - target * sum(w[s] for s in sulfur))
    for s in sulfur:
        w[s] *= k
    total = sum(w.values())
    entries = tuple(Entry(s, v / total) for s, v in sorted(w.items()))
    return Composition(id=comp_id("crude", 1), stream="crude", version=1, entries=entries,
                       basis_mass_kg=cfg.basis_mass_kg)


def synthetic_measurements(cfg: Config, calc_v1: Mapping[tuple[str, str], float],
                           crude_sulfur_wt_pct: float) -> list[PropertyValue]:
    """Lab values = composition-v1 results + seeded noise bounded by a fraction of the R6 tolerance.

    Diesel sulfur carries a deliberate bias beyond the tolerance, to drive the correction to composition v2.
    `calc_v1` maps (stream, property) to the run-cut-v1 value.
    """
    m = cfg.measurements
    rng = random.Random(cfg.seed)

    def noise(prop: str) -> float:
        bound = m.noise_fraction_of_tolerance * cfg.tolerance(prop)
        return rng.uniform(-bound, bound)

    def obs(oid: str, subject: str, prop: str, value: float, digits: int, procedure: str, date: str) -> PropertyValue:
        return PropertyValue(id=oid, subject=subject, property=prop, value=round(value, digits), unit="PERCENT",
                             origin="measured", procedure=procedure, lab=m.lab, date=date)

    out: list[PropertyValue] = []
    for f in FRACTIONS:
        out.append(obs(f"obs-{f}-yield-meas", f, "yield", calc_v1[(f, "yield")] + noise("yield"), 2,
                       m.tbp_procedure, m.tbp_date))
        sulfur = calc_v1[(f, "sulfur_content")]
        if f == "diesel":
            sulfur *= 1.0 + m.diesel_sulfur_relative_bias
        out.append(obs(f"obs-{f}-S-meas", f, "sulfur_content", sulfur + noise("sulfur_content"), 3,
                       m.sulfur_procedure, m.sulfur_date))
    out.append(obs("obs-crude-S-meas", "crude", "sulfur_content", crude_sulfur_wt_pct + noise("sulfur_content"), 3,
                   m.sulfur_procedure, m.sulfur_date))
    out.append(obs("obs-crude-S-meas-hist", "crude", "sulfur_content",
                   crude_sulfur_wt_pct + noise("sulfur_content"), 3, m.historical_procedure, m.historical_date))
    return out
