"""RDF serializer of a Scenario, plus a small deterministic Turtle/TriG writer.

The writer sorts everything and inlines blank nodes (every blank node in our graphs is a tree), so the
same triples always give the same bytes, whatever blank-node ids a parser assigned.
"""

from __future__ import annotations

import csv
import io
import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from pathlib import Path

import yaml
from pyoxigraph import BlankNode, Literal, NamedNode, RdfFormat, parse

from .config import ROOT
from .model import Scenario

PREFIXES = {
    "rfd": "https://example.org/refinery-demo/",
    "prov": "http://www.w3.org/ns/prov#",
    "sosa": "http://www.w3.org/ns/sosa/",
    "qudt": "http://qudt.org/schema/qudt/",
    "unit": "http://qudt.org/vocab/unit/",
    "skos": "http://www.w3.org/2004/02/skos/core#",
    "dcat": "http://www.w3.org/ns/dcat#",
    "dct": "http://purl.org/dc/terms/",
    "sssom": "https://w3id.org/sssom/",
    "semapv": "https://w3id.org/semapv/vocab/",
    "sh": "http://www.w3.org/ns/shacl#",
    "owl": "http://www.w3.org/2002/07/owl#",
    "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",
    "xsd": "http://www.w3.org/2001/XMLSchema#",
    "linkml": "https://w3id.org/linkml/",
    "oboInOwl": "http://www.geneontology.org/formats/oboInOwl#",
    "CHEBI": "http://purl.obolibrary.org/obo/CHEBI_",
}
RDF_TYPE = NamedNode(PREFIXES["rdf"] + "type")
XSD = PREFIXES["xsd"]
GRAPHS = ("schema", "shapes", "vocab", "mappings", "instances", "dataset")

Term = NamedNode | BlankNode | Literal
Triple = tuple[NamedNode | BlankNode, NamedNode, Term]


def round_sig(x: float) -> float:
    """Stable float formatting for every output: 10 significant digits."""
    return float(f"{x:.10g}")


def iri(curie: str) -> NamedNode:
    prefix, local = curie.split(":", 1)
    return NamedNode(PREFIXES[prefix] + local)


def lit(value: object, datatype: str | None = None) -> Literal:
    if isinstance(value, bool):
        return Literal("true" if value else "false", datatype=NamedNode(XSD + "boolean"))
    if isinstance(value, int):
        return Literal(str(value), datatype=NamedNode(XSD + "integer"))
    if isinstance(value, float):
        return Literal(repr(round_sig(value)), datatype=NamedNode(XSD + "double"))
    if datatype:
        return Literal(str(value), datatype=NamedNode(XSD + datatype))
    return Literal(str(value))


# ---------------------------------------------------------------- instances graph

def instance_triples(sc: Scenario) -> list[Triple]:
    ns = sc.meta.namespace
    out: list[Triple] = []

    def node(oid: str) -> NamedNode:
        return NamedNode(ns + oid)

    def add(s: str, p: str, o: Term | str | float | int | bool | None, datatype: str | None = None) -> None:
        if o is None:
            return
        obj = o if isinstance(o, (NamedNode, Literal)) else lit(o, datatype)
        out.append((node(s), iri(p), obj))

    def ref(oid: str | None) -> NamedNode | None:
        return None if oid is None else node(oid)

    def typed(s: str, *classes: str) -> None:
        for c in classes:
            out.append((node(s), RDF_TYPE, iri(c)))

    for sp in sc.species.values():
        typed(sp.id, "rfd:DefinedMolecule" if sp.kind == "molecule" else "rfd:MolecularLump")
        add(sp.id, "rdfs:label", sp.label)
        add(sp.id, "rfd:formula", sp.formula)
        add(sp.id, "rfd:molar_mass", sp.molar_mass)
        add(sp.id, "rfd:sulfur_mass_fraction", sp.sulfur_mass_fraction)
        add(sp.id, "rfd:smiles" if sp.kind == "molecule" else "rfd:representative_smiles", sp.smiles)
        add(sp.id, "rfd:inchikey", sp.inchikey)
        add(sp.id, "rfd:cas", sp.cas)
        add(sp.id, "oboInOwl:hasDbXref", sp.chebi_xref and iri(sp.chebi_xref))
        add(sp.id, "rfd:series", ref(sp.series and f"series-{sp.series}"))
        add(sp.id, "rfd:carbon_number", sp.carbon_number)
        add(sp.id, "rfd:approximate", sp.approximate)
        add(sp.id, "rfd:representation", node("representation-" + ("explicit" if sp.kind == "molecule" else "MTHS")))
        add(sp.id, "rfd:boiling_point", node(sp.boiling_point))
    for sa in sc.samples.values():
        typed(sa.id, "rfd:CrudeSample")
        add(sa.id, "rdfs:label", sa.label)
        add(sa.id, "rfd:received_on", sa.received_on, "date")
        add(sa.id, "rfd:lab", sa.lab)
        add(sa.id, "rfd:analyst", sa.analyst)
    for st in sc.streams.values():
        typed(st.id, "rfd:Stream")
        add(st.id, "rdfs:label", st.label)
        add(st.id, "rfd:fraction_type", node(f"fraction-{st.fraction_type}"))
        add(st.id, "rfd:basis_mass_kg", st.basis_mass_kg)
        add(st.id, "prov:wasGeneratedBy", ref(st.generated_by))
        add(st.id, "rfd:from_sample", ref(st.from_sample))
    for c in sc.compositions.values():
        typed(c.id, "rfd:Composition")
        add(c.id, "rfd:of_stream", node(c.stream))
        add(c.id, "rfd:version", c.version)
        add(c.id, "rfd:is_current", sc.is_current(c.id))
        add(c.id, "rfd:basis_mass_kg", c.basis_mass_kg)
        add(c.id, "prov:wasRevisionOf", ref(c.was_revision_of))
        add(c.id, "prov:wasGeneratedBy", ref(c.generated_by))
        for i, e in enumerate(c.entries, 1):
            eid = f"{c.id}-e{i}"
            add(c.id, "rfd:entry", node(eid))
            typed(eid, "rfd:CompositionEntry")
            add(eid, "rfd:species", node(e.species))
            add(eid, "rfd:mass_fraction", e.mass_fraction)
    for op in sc.observable_properties.values():
        typed(op.id, "sosa:ObservableProperty")
        add(op.id, "rdfs:label", op.label)
        add(op.id, "qudt:unit", iri(f"unit:{op.unit}"))
        add(op.id, "rfd:comparison_tolerance", op.comparison_tolerance)
    for pv in sc.properties.values():
        typed(pv.id, "sosa:Observation")
        add(pv.id, "sosa:hasFeatureOfInterest", node(pv.subject))
        add(pv.id, "sosa:observedProperty", node(pv.property))
        add(pv.id, "sosa:hasSimpleResult", float(pv.value))
        add(pv.id, "qudt:unit", iri(f"unit:{pv.unit}"))
        add(pv.id, "rfd:origin", pv.origin)
        add(pv.id, "sosa:usedProcedure", ref(pv.procedure))
        add(pv.id, "prov:wasInformedBy", ref(pv.run))
        add(pv.id, "rfd:lab", pv.lab)
        add(pv.id, "rfd:date", pv.date, "date")
    for me in sc.method_editions.values():
        typed(me.id, "rfd:MethodEdition")
        add(me.id, "rdfs:label", me.label)
        add(me.id, "rfd:status", me.status)
        add(me.id, "rfd:supersedes", ref(me.supersedes))
        add(me.id, "rfd:source", me.source)
    for ds in sc.data_sources.values():
        typed(ds.id, "rfd:DataSource")
        add(ds.id, "rdfs:label", ds.label)
    agents = sorted({r.agent for r in sc.runs.values()})
    for a in agents:
        typed(a, "prov:SoftwareAgent")
        add(a, "rdfs:label", f"{a}（Python 管线）")
    for r in sc.runs.values():
        typed(r.id, "rfd:CalculationRun", "prov:Activity")
        add(r.id, "rfd:kind", r.kind)
        for u in r.used:
            add(r.id, "prov:used", node(u))
        for g in r.generated:
            add(r.id, "prov:generated", node(g))
        add(r.id, "prov:startedAtTime", r.started_at, "dateTime")
        add(r.id, "prov:wasAssociatedWith", node(r.agent))
        add(r.id, "rfd:code_version", r.code_version)
    for u in sc.units.values():
        typed(u.id, "rfd:ProcessUnit")
        add(u.id, "rfd:unit_type", u.unit_type)
        for s in u.inlets:
            add(u.id, "rfd:inlet", node(s))
        for s in u.outlets:
            add(u.id, "rfd:outlet", node(s))
    for cs in sc.cut_schemes.values():
        typed(cs.id, "rfd:CutScheme")
        add(cs.id, "rfd:version", cs.version)
        add(cs.id, "rfd:illustrative", cs.illustrative)
        for cut in cs.cuts:
            cid = f"{cs.id}-{cut.fraction_type}"
            add(cs.id, "rfd:cut", node(cid))
            typed(cid, "rfd:Cut")
            add(cid, "rfd:fraction_type", node(f"fraction-{cut.fraction_type}"))
            add(cid, "rfd:cut_start", cut.cut_start)
            add(cid, "rfd:cut_end", cut.cut_end)
    for rr in sc.reaction_rules.values():
        typed(rr.id, "rfd:ReactionRule")
        add(rr.id, "rfd:version", rr.version)
        target = rr.applies_to if rr.applies_to in sc.species else f"series-{rr.applies_to}"
        add(rr.id, "rfd:applies_to", node(target))
        add(rr.id, "rfd:reactant", node(rr.reactant))
        for i, p in enumerate(rr.products, 1):
            pid = f"{rr.id}-p{i}"
            add(rr.id, "rfd:product", node(pid))
            typed(pid, "rfd:ReactionProduct")
            add(pid, "rfd:species", node(p.species))
            add(pid, "rfd:nu", p.nu)
        add(rr.id, "rfd:h2_nu", rr.h2_nu)
        add(rr.id, "rfd:conversion", rr.conversion)
        add(rr.id, "rfd:illustrative", rr.illustrative)
    return out


def dataset_triples(sc: Scenario) -> list[Triple]:
    """DCAT description of the instance data, marked synthetic."""
    ns = sc.meta.namespace
    d = NamedNode(ns + "dataset-C01")
    issued = sc.meta.generated_at[:10]
    triples: list[Triple] = [
        (d, RDF_TYPE, iri("dcat:Dataset")),
        (d, iri("dct:title"), Literal("合成原油 C-01 炼油场景 demo 数据（合成数据）", language="zh")),
        (d, iri("dct:description"), Literal(
            "全部为脚本生成的合成数据：原油组成、实测值、切割点和转化率都是示意参数，不代表任何真实原油、装置或化验单。",
            language="zh")),
        (d, iri("dct:description"), Literal(
            "Synthetic data only: compositions, measurements, cut points and conversions are illustrative.",
            language="en")),
        (d, iri("dcat:keyword"), Literal("合成数据", language="zh")),
        (d, iri("dcat:keyword"), Literal("synthetic data", language="en")),
        (d, iri("dct:license"), NamedNode("https://creativecommons.org/licenses/by/4.0/")),
        (d, iri("dct:issued"), lit(issued, "date")),
        (d, iri("rfd:synthetic"), lit(True)),
        (d, iri("rfd:seed"), lit(sc.meta.seed)),
        (d, iri("rfd:code_version"), lit(sc.meta.code_version)),
        (d, iri("dct:conformsTo"), NamedNode("https://example.org/refinery-demo")),
    ]
    for name in GRAPHS:
        if name != "dataset":
            triples.append((d, iri("dct:hasPart"), NamedNode(f"{ns}graph/{name}")))
    return triples


SSSOM = ROOT / "mappings" / "refinery-demo.sssom.tsv"
UNVERIFIED = "TODO-verify:"


def read_sssom(path: Path = SSSOM) -> tuple[dict, list[dict[str, str]]]:
    """The SSSOM table: its YAML header (lines starting with `#`) and its rows, empty cells dropped."""
    lines = path.read_text(encoding="utf-8").splitlines()
    header = yaml.safe_load("\n".join(line[2:] for line in lines if line.startswith("#")))
    body = "\n".join(line for line in lines if not line.startswith("#"))
    rows = [{k: v for k, v in row.items() if v} for row in csv.DictReader(io.StringIO(body), delimiter="\t")]
    return header, rows


def mapping_triples(path: Path = SSSOM) -> list[Triple]:
    """SSSOM rows as sssom:Mapping records. Unverified object ids stay literals (`TODO-verify:` prefix)."""
    header, rows = read_sssom(path)
    curies = header["curie_map"]

    def expand(curie: str) -> NamedNode:
        prefix, local = curie.split(":", 1)
        return NamedNode(curies[prefix] + local)

    out: list[Triple] = []
    for i, row in enumerate(rows, 1):
        m = iri(f"rfd:mapping-{i}")
        out.append((m, RDF_TYPE, iri("sssom:Mapping")))
        out.append((m, iri("sssom:subject_id"), expand(row["subject_id"])))
        out.append((m, iri("sssom:predicate_id"), expand(row["predicate_id"])))
        obj = row["object_id"]
        out.append((m, iri("sssom:object_id"), Literal(obj) if obj.startswith(UNVERIFIED) else expand(obj)))
        out.append((m, iri("sssom:mapping_justification"), expand(row["mapping_justification"])))
        if row.get("object_label"):
            out.append((m, iri("sssom:object_label"), Literal(row["object_label"])))
        if row.get("comment"):
            out.append((m, iri("rdfs:comment"), Literal(row["comment"], language="zh")))
    return out


def parse_turtle(text: str) -> list[Triple]:
    return [(q.subject, q.predicate, q.object) for q in parse(text, format=RdfFormat.TURTLE)]  # type: ignore[misc]


# ---------------------------------------------------------------- shapes: splice queries/ into rules.ttl

def shape_select(cq: str) -> str:
    """Turn queries/<cq>.rq into a SHACL-SPARQL select: drop PREFIX/FROM/ORDER BY and comments,
    activate `#@shape` lines, and rename the `#@this` variable to $this."""
    text = (ROOT / "queries" / f"{cq}.rq").read_text(encoding="utf-8")
    (focus,) = re.findall(r"^#@this (\?\w+)$", text, flags=re.M)
    lines = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#@shape "):
            line = line.replace("#@shape ", "", 1)
        elif stripped.startswith(("#", "PREFIX", "FROM", "ORDER BY")) or not stripped:
            continue
        lines.append(line)
    body = "\n".join(lines)
    return re.sub(re.escape(focus) + r"\b", "$this", body)


def rules_turtle() -> str:
    text = (ROOT / "shapes" / "rules.ttl").read_text(encoding="utf-8")
    for cq in sorted(set(re.findall(r'"@@(cq\d)@@"', text))):
        text = text.replace(f'"@@{cq}@@"', '"""\n' + shape_select(cq) + '"""')
    return text


# ---------------------------------------------------------------- deterministic writer

def _curie(n: NamedNode, prefixes: dict[str, str]) -> str:
    v = n.value
    best = max((ns for ns in prefixes.values() if v.startswith(ns)), key=len, default=None)
    if best is not None:
        local = v[len(best):]
        if re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_\-]*", local) or local == "":
            name = next(k for k, ns in prefixes.items() if ns == best)
            return f"{name}:{local}"
    return f"<{v}>"


def _escape(s: str) -> str:
    s = s.replace("\\", "\\\\").replace('"', '\\"')
    if "\n" in s:
        return '"""' + s.replace("\r", "\\r") + '"""'
    return '"' + s.replace("\r", "\\r").replace("\t", "\\t") + '"'


def _literal(t: Literal, prefixes: dict[str, str]) -> str:
    dt = t.datatype.value
    if t.language:
        return f"{_escape(t.value)}@{t.language}"
    if dt == XSD + "string":
        return _escape(t.value)
    if dt == XSD + "boolean" and t.value in ("true", "false"):
        return t.value
    if dt == XSD + "integer" and re.fullmatch(r"[+-]?\d+", t.value):
        return t.value
    return f"{_escape(t.value)}^^{_curie(t.datatype, prefixes)}"


def turtle_body(triples: Iterable[Triple], prefixes: dict[str, str], indent: str = "") -> list[str]:
    by_subject: dict[object, list[tuple[NamedNode, Term]]] = defaultdict(list)
    for s, p, o in set(triples):
        by_subject[s].append((p, o))
    as_object = Counter(o for pos in by_subject.values() for _, o in pos if isinstance(o, BlankNode))
    shared = [b for b, n in as_object.items() if n > 1]
    if shared:
        raise ValueError(f"blank node used as object more than once: {shared[0]}")

    def term(t: Term) -> str:
        if isinstance(t, NamedNode):
            return _curie(t, prefixes)
        if isinstance(t, Literal):
            return _literal(t, prefixes)
        pos = by_subject.get(t, [])
        return "[ " + " ; ".join(po_list(pos)) + " ]" if pos else "[]"

    def po_list(pos: list[tuple[NamedNode, Term]]) -> list[str]:
        grouped: dict[str, list[str]] = defaultdict(list)
        for p, o in pos:
            grouped["a" if p == RDF_TYPE else term(p)].append(term(o))
        order = sorted(grouped, key=lambda k: (k != "a", k))
        return [f"{p} {' , '.join(sorted(grouped[p]))}" for p in order]

    blocks = []
    for s, pos in by_subject.items():
        if isinstance(s, BlankNode) and as_object[s]:
            continue  # printed inline where it is used
        head = term(s) if isinstance(s, NamedNode) else "[]"
        lines = po_list(pos)
        blocks.append((head, lines))
    out = []
    for head, lines in sorted(blocks, key=lambda b: (b[0], b[1])):
        out.append(f"{indent}{head}")
        for i, line in enumerate(lines):
            out.append(f"{indent}    {line} {'.' if i == len(lines) - 1 else ';'}")
        out.append("")
    return out


def _prefix_lines(prefixes: dict[str, str]) -> list[str]:
    return [f"@prefix {k}: <{v}> ." for k, v in sorted(prefixes.items())] + [""]


def to_turtle(triples: Iterable[Triple], prefixes: dict[str, str] = PREFIXES) -> str:
    return "\n".join(_prefix_lines(prefixes) + turtle_body(triples, prefixes)).rstrip() + "\n"


def to_trig(graphs: dict[str, list[Triple]], namespace: str, prefixes: dict[str, str] = PREFIXES) -> str:
    lines = _prefix_lines(prefixes)
    for name in GRAPHS:
        lines.append(f"<{namespace}graph/{name}> {{")
        lines += turtle_body(graphs[name], prefixes, indent="  ")
        lines.append("}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def all_graphs(sc: Scenario, instances: list[Triple] | None = None) -> dict[str, list[Triple]]:
    vocab = [t for f in sorted((ROOT / "vocab").glob("*.ttl")) for t in parse_turtle(f.read_text(encoding="utf-8"))]
    return {
        "schema": parse_turtle((ROOT / "schema" / "generated" / "refinery_demo.owl.ttl").read_text(encoding="utf-8")),
        "shapes": parse_turtle((ROOT / "shapes" / "generated.ttl").read_text(encoding="utf-8"))
        + parse_turtle(rules_turtle()),
        "vocab": vocab,
        "mappings": mapping_triples(),
        "instances": instance_triples(sc) if instances is None else instances,
        "dataset": dataset_triples(sc),
    }
