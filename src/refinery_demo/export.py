"""JSON serializer of a Scenario (docs/contract.md §4), plus query-result and validation JSON."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

from .model import COLLECTIONS, Composition, CutScheme, Scenario
from .rdf import read_sssom, round_sig

# (predicate as written in lineage, RDF predicate it mirrors)
LINEAGE_PREDICATES = {
    "wasInformedBy": "prov:wasInformedBy",
    "hasFeatureOfInterest": "sosa:hasFeatureOfInterest",
    "usedProcedure": "sosa:usedProcedure",
    "used": "prov:used",
    "wasGeneratedBy": "prov:wasGeneratedBy",
    "wasRevisionOf": "prov:wasRevisionOf",
    "of_stream": "rfd:of_stream",
    "from_sample": "rfd:from_sample",
}


def _clean(value: object) -> object:
    if isinstance(value, float):
        return round_sig(value)
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if v is not None}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    return value


def _record(sc: Scenario, obj: object) -> dict:
    if isinstance(obj, Composition):
        return {
            "id": obj.id, "stream": obj.stream, "version": obj.version, "is_current": sc.is_current(obj.id),
            "basis_mass_kg": obj.basis_mass_kg, "was_revision_of": obj.was_revision_of, "generated_by": obj.generated_by,
            "entries": [asdict(e) for e in obj.entries],
        }
    if isinstance(obj, CutScheme):  # cut_start / cut_end stay explicit null at open ends
        return {"id": obj.id, "version": obj.version, "illustrative": obj.illustrative,
                "cuts": [{"fraction_type": c.fraction_type, "cut_start": c.cut_start, "cut_end": c.cut_end}
                         for c in obj.cuts]}
    return asdict(obj)  # type: ignore[call-overload]


def lineage(sc: Scenario) -> list[dict[str, str]]:
    """Edges point from the derived thing to its source: value -> run, run -> input, comp v2 -> v1."""
    edges: set[tuple[str, str, str]] = set()
    for pv in sc.properties.values():
        if pv.run:
            edges.add((pv.id, "wasInformedBy", pv.run))
        if pv.procedure:
            edges.add((pv.id, "usedProcedure", pv.procedure))
        if pv.origin == "measured":  # a measured value reaches the sample through the stream it was measured on
            edges.add((pv.id, "hasFeatureOfInterest", pv.subject))
    for r in sc.runs.values():
        edges.update((r.id, "used", u) for u in r.used)
    for c in sc.compositions.values():
        edges.add((c.id, "of_stream", c.stream))
        if c.generated_by:
            edges.add((c.id, "wasGeneratedBy", c.generated_by))
        if c.was_revision_of:
            edges.add((c.id, "wasRevisionOf", c.was_revision_of))
    for s in sc.streams.values():
        if s.generated_by:
            edges.add((s.id, "wasGeneratedBy", s.generated_by))
        if s.from_sample:
            edges.add((s.id, "from_sample", s.from_sample))
    return [{"from": a, "predicate": p, "to": b} for a, p, b in sorted(edges)]


def scenario_json(sc: Scenario) -> dict:
    m = sc.meta
    out: dict = {"meta": {"synthetic": True, "seed": m.seed, "code_version": m.code_version,
                          "generated_at": m.generated_at, "namespace": m.namespace,
                          "disclaimers": list(m.disclaimers)}}
    for name in COLLECTIONS.values():
        items = sorted(getattr(sc, name).values(), key=lambda o: o.id)
        out[name] = [_record(sc, o) for o in items]
    out["lineage"] = lineage(sc)
    cleaned = _clean(out)
    for scheme in cleaned["cut_schemes"]:  # keep explicit nulls the contract asks for
        for cut, src in zip(scheme["cuts"], sc.cut_schemes[scheme["id"]].cuts):
            cut.setdefault("cut_start", src.cut_start)
            cut.setdefault("cut_end", src.cut_end)
    return cleaned  # type: ignore[return-value]


def mappings_json() -> dict:
    """The SSSOM table as the web reads it: the header's curie map and the rows, empty cells dropped."""
    header, rows = read_sssom()
    return {"curie_map": header["curie_map"], "mappings": rows}


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=False) + "\n", encoding="utf-8")
