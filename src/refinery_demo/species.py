"""Species library: explicit molecules + the series x carbon-number lump grid.

Formula, molar mass and sulfur mass fraction come from RDKit. Normal boiling points come from the
`chemicals` package (cached in data/cache/boiling_points.json), else linear interpolation within the
series, else (desulfurized product lumps) carried over from the feed cell. An explicit molecule's ChEBI
id is the ChEBI entry with the same InChIKey (cached in data/cache/chebi.json).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from rdkit import Chem
from rdkit.Chem import Descriptors, rdMolDescriptors

from .config import ROOT
from .model import DataSource, PropertyValue, Species

BP_CACHE = ROOT / "data" / "cache" / "boiling_points.json"
CHEBI_CACHE = ROOT / "data" / "cache" / "chebi.json"
CHEBI_SEARCH = "https://www.ebi.ac.uk/chebi/backend/api/public/es_search/?term="
GRID = tuple(range(6, 31, 4))  # C6 .. C30, step 4


@dataclass(frozen=True)
class Series:
    code: str
    label: str
    template: Callable[[int], str]
    start: int


# Representative molecule templates from the design plan (n = carbon number).
SERIES: tuple[Series, ...] = (
    Series("P", "正构烷烃", lambda n: "C" * n, 6),
    Series("I", "异构烷烃", lambda n: "CC(C)" + "C" * (n - 3), 6),
    Series("N", "环烷", lambda n: "C" * (n - 6) + "C1CCCCC1", 6),
    Series("A1", "单环芳烃", lambda n: "C" * (n - 6) + "c1ccccc1", 6),
    Series("A2", "双环芳烃", lambda n: "C" * (n - 10) + "c1ccc2ccccc2c1", 10),
    Series("T", "噻吩类", lambda n: "C" * (n - 4) + "c1cccs1", 6),
    Series("BT", "苯并噻吩类", lambda n: "C" * (n - 8) + "c1ccc2sccc2c1", 10),
    Series("DBT", "二苯并噻吩类", lambda n: "C" * (n - 12) + "c1ccc2c(c1)sc1ccccc12", 14),
)

# Direct-desulfurization product of each sulfur series cell, same carbon number (atom balance is tested).
PRODUCT_SERIES: dict[str, Series] = {
    "T": Series("T_HDS", "噻吩类脱硫产物", lambda n: "C" * n, 6),
    "BT": Series("BT_HDS", "苯并噻吩类脱硫产物", lambda n: "C" * (n - 8) + "c1ccc(CC)cc1", 10),
    "DBT": Series("DBT_HDS", "二苯并噻吩类脱硫产物", lambda n: "C" * (n - 12) + "c1ccc(-c2ccccc2)cc1", 14),
}


@dataclass(frozen=True)
class Molecule:
    id: str
    label: str
    smiles: str
    series: str | None = None
    carbon_number: int | None = None
    product: str | None = None  # direct-desulfurization product, for sulfur species


MOLECULES: tuple[Molecule, ...] = (
    Molecule("thiophene", "噻吩", "c1ccsc1", "T", 4, "n-butane"),
    Molecule("benzothiophene", "苯并噻吩", "c1ccc2sccc2c1", "BT", 8, "ethylbenzene"),
    Molecule("dbt", "二苯并噻吩（DBT）", "c1ccc2c(c1)sc1ccccc12", "DBT", 12, "biphenyl"),
    Molecule("dmdbt46", "4,6-二甲基二苯并噻吩（4,6-DMDBT）", "Cc1cccc2c1sc1c(C)cccc12", "DBT", 14, "dmbp33"),
    Molecule("n-butane", "正丁烷", "CCCC", "T_HDS", 4),
    Molecule("ethylbenzene", "乙苯", "CCc1ccccc1", "BT_HDS", 8),
    Molecule("biphenyl", "联苯", "c1ccc(-c2ccccc2)cc1", "DBT_HDS", 12),
    Molecule("dmbp33", "3,3'-二甲基联苯", "Cc1cccc(-c2cccc(C)c2)c1", "DBT_HDS", 14),
    Molecule("dihydrogen", "氢气", "[H][H]"),
    Molecule("hydrogen-sulfide", "硫化氢", "S"),
)
GRID_MOLECULES = {("DBT", 14): "dmdbt46"}  # the DBT@C14 cell is the explicit 4,6-DMDBT


@dataclass(frozen=True)
class Library:
    species: dict[str, Species]
    boiling_points: dict[str, PropertyValue]
    data_sources: dict[str, DataSource]
    crude_cells: dict[str, tuple[tuple[int, str], ...]]  # series -> (carbon number, species id), crude only
    product_of: dict[str, str]  # sulfur species -> desulfurized product species


def lump_id(series: str, n: int) -> str:
    return f"lump-{series}-C{n}"


def bp_id(species_id: str) -> str:
    return f"obs-{species_id}-tb"


def mol_props(smiles: str) -> tuple[str, float, float, str]:
    """formula, molar mass (g/mol), sulfur mass fraction, InChIKey."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        raise ValueError(f"bad SMILES {smiles!r}")
    mw = Descriptors.MolWt(mol)
    n_s = sum(1 for a in mol.GetAtoms() if a.GetSymbol() == "S")
    w_s = n_s * Chem.GetPeriodicTable().GetAtomicWeight("S") / mw
    return rdMolDescriptors.CalcMolFormula(mol), mw, w_s, Chem.MolToInchiKey(mol)


def lookup_boiling_point(inchikey: str) -> dict:
    """Query `chemicals`: first non-JOBACK source, else JOBACK. Tb in kelvin."""
    from chemicals import CAS_from_any, Tb, Tb_methods

    try:
        cas = CAS_from_any("InChIKey=" + inchikey)
    except Exception:  # not in the chemicals database
        return {"cas": None, "methods": [], "method": None, "tb_k": None}
    methods = list(Tb_methods(cas))
    chosen = next((m for m in methods if m != "JOBACK"), "JOBACK" if "JOBACK" in methods else None)
    tb_k = float(Tb(cas, method=chosen)) if chosen else None
    return {"cas": cas, "methods": methods, "method": chosen, "tb_k": tb_k}


def lookup_chebi(inchikey: str) -> dict:
    """The ChEBI entry whose InChIKey equals this one, from ChEBI's public search; chebi is None when there is none."""
    try:
        with urllib.request.urlopen(CHEBI_SEARCH + urllib.parse.quote(inchikey), timeout=60) as resp:
            hits = [h["_source"] for h in json.load(resp)["results"]]
    except urllib.error.HTTPError as e:
        if e.code != 404:  # the search answers "no compound matches" with 404
            raise
        hits = []
    same = [h for h in hits if h.get("inchikey") == inchikey]  # the search also matches names; keep exact keys only
    if len(same) > 1:
        raise ValueError(f"{inchikey}: {len(same)} ChEBI entries share this InChIKey")
    return {"chebi": same[0]["chebi_accession"], "name": same[0]["name"]} if same else {"chebi": None, "name": None}


def load_cache(path: Path, keys: list[str], lookup: Callable[[str], dict], refresh: bool = False) -> dict[str, dict]:
    """Lookups by InChIKey, kept in a JSON file; only keys missing from the file are looked up."""
    cache = {} if refresh or not path.exists() else json.loads(path.read_text(encoding="utf-8"))
    missing = [k for k in keys if k not in cache]
    for k in missing:
        cache[k] = lookup(k)
    if missing:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(cache, indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    return cache


def linear(n: float, points: list[tuple[int, float]], extrapolate: bool) -> float:
    """Piecewise-linear in carbon number. Beyond the ends: extend the end segment, or hold the end value."""
    pts = sorted(points)
    if len(pts) == 1 or (not extrapolate and n <= pts[0][0]):
        return pts[0][1]
    if not extrapolate and n >= pts[-1][0]:
        return pts[-1][1]
    i = 1
    while i < len(pts) - 1 and pts[i][0] < n:
        i += 1
    (x0, y0), (x1, y1) = pts[i - 1], pts[i]
    return y0 + (y1 - y0) * (n - x0) / (x1 - x0)


def interpolate_in_series(n: int, series_points: list[tuple[int, float]], paraffins: list[tuple[int, float]]) -> float:
    """Linear interpolation within a series, done on the offset from the n-paraffin curve.

    Homologous series run roughly parallel to the n-paraffins, so interpolating the offset works with a single
    known point (the BT series has only benzothiophene) and does not run away at the ends (the offset is held).
    """
    offsets = [(k, tb - linear(k, paraffins, extrapolate=True)) for k, tb in series_points]
    return linear(n, paraffins, extrapolate=True) + linear(n, offsets, extrapolate=False)


def build_library(refresh_cache: bool = False) -> Library:
    # 1. Specs: (id, kind, label, smiles, series, carbon_number)
    specs: list[tuple[str, str, str, str, str | None, int | None]] = [
        (m.id, "molecule", m.label, m.smiles, m.series, m.carbon_number) for m in MOLECULES
    ]
    product_of = {m.id: m.product for m in MOLECULES if m.product}
    crude_cells: dict[str, list[tuple[int, str]]] = {s.code: [] for s in SERIES}
    for m in MOLECULES:
        if m.series in crude_cells:
            crude_cells[m.series].append((m.carbon_number, m.id))  # type: ignore[arg-type]
    for s in SERIES:
        for n in GRID:
            if n < s.start or (s.code, n) in GRID_MOLECULES:
                continue
            sid = lump_id(s.code, n)
            specs.append((sid, "lump", f"{s.label} C{n}", s.template(n), s.code, n))
            crude_cells[s.code].append((n, sid))
            if s.code in PRODUCT_SERIES:
                p = PRODUCT_SERIES[s.code]
                pid = lump_id(p.code, n)
                specs.append((pid, "lump", f"{p.label} C{n}", p.template(n), p.code, n))
                product_of[sid] = pid

    props = {sid: mol_props(smiles) for sid, _, _, smiles, _, _ in specs}
    carried = set(product_of[k] for k in product_of if k.startswith("lump-"))
    looked_up = [sid for sid, *_ in specs if sid not in carried]
    cache = load_cache(BP_CACHE, sorted({props[sid][3] for sid in looked_up}), lookup_boiling_point, refresh_cache)
    chebi = load_cache(CHEBI_CACHE, sorted(props[m.id][3] for m in MOLECULES), lookup_chebi, refresh_cache)

    # 2. Boiling points: reference/JOBACK lookups, then series interpolation, then carry-over.
    tb_c: dict[str, tuple[float, str, str]] = {}  # species -> (°C, origin, procedure)
    for sid in looked_up:
        hit = cache[props[sid][3]]
        if hit["tb_k"] is not None:
            reference = hit["method"] != "JOBACK"
            tb_c[sid] = (hit["tb_k"] - 273.15, "reference" if reference else "estimated",
                         f"chemicals-{hit['method']}" if reference else "JOBACK")
    by_series: dict[str, list[tuple[int, float]]] = {}
    for sid, _, _, _, series, n in specs:
        if sid in tb_c and series is not None:
            by_series.setdefault(series, []).append((n, tb_c[sid][0]))  # type: ignore[arg-type]
    for sid, _, _, _, series, n in specs:
        if sid in looked_up and sid not in tb_c:
            tb_c[sid] = (interpolate_in_series(n, by_series[series], by_series["P"]),  # type: ignore[arg-type,index]
                         "estimated", "series_interpolation")
    for feed, prod in product_of.items():
        if prod in carried:
            tb_c[prod] = (tb_c[feed][0], "estimated", "hds_feed_carryover")

    species: dict[str, Species] = {}
    bps: dict[str, PropertyValue] = {}
    for sid, kind, label, smiles, series, n in specs:
        formula, mw, w_s, inchikey = props[sid]
        cas = cache.get(inchikey, {}).get("cas") if kind == "molecule" else None
        species[sid] = Species(
            id=sid, kind=kind, label=label, formula=formula, molar_mass=mw, sulfur_mass_fraction=w_s,  # type: ignore[arg-type]
            smiles=smiles, approximate=kind == "lump", boiling_point=bp_id(sid),
            inchikey=inchikey if kind == "molecule" else None, cas=cas,
            chebi_xref=chebi[inchikey]["chebi"] if kind == "molecule" else None, series=series, carbon_number=n,
            representative_smiles=smiles if kind == "lump" else None,
        )
        value, origin, procedure = tb_c[sid]
        bps[sid] = PropertyValue(id=bp_id(sid), subject=sid, property="normal_boiling_point", value=value,
                                 unit="DEG_C", origin=origin, procedure=procedure)  # type: ignore[arg-type]

    sources = {pv.procedure: DataSource(id=pv.procedure, label=_source_label(pv.procedure))  # type: ignore[arg-type,misc]
               for pv in bps.values()}
    return Library(
        species=species, boiling_points=bps, data_sources=dict(sorted(sources.items())),
        crude_cells={k: tuple(sorted(v)) for k, v in crude_cells.items()}, product_of=product_of,
    )


def _source_label(procedure: str) -> str:
    if procedure.startswith("chemicals-"):
        return f"chemicals 1.5.2 正常沸点数据源 {procedure.split('-', 1)[1]}"
    return {
        "JOBACK": "Joback 基团贡献法估算（chemicals 1.5.2）",
        "series_interpolation": "同系列内按碳数线性插值（对正构烷烃沸点的差值插值，两端取最近的已知差值）",
        "hds_feed_carryover": "沿用加氢原料那一格的沸点（近似）",
    }[procedure]
