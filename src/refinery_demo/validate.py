"""Bad-data generation (one defect per rule) and pySHACL validation into a rule x dataset matrix.

Acceptance (docs/contract.md §5): good data has no Violation and exactly the baseline warning
(R5 on the GB/T 17040-2008 record); each bad-Rn file adds results of rule Rn on one focus node and
removes nothing.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass

from pyoxigraph import BlankNode, Literal, NamedNode

from .config import ROOT
from .model import Scenario
from .rdf import PREFIXES, RDF_TYPE, Triple, iri, lit, parse_turtle, round_sig, rules_turtle

RULES = (
    ("R1", "性质和单位对得上", "Violation"),
    ("R2", "组成的质量分数之和为 1", "Violation"),
    ("R3", "装置进出质量平衡（0.1%）", "Violation"),
    ("R4", "同一切割方案里区间不重叠", "Violation"),
    ("R5", "实测用的方法版本已被代替", "Warning"),
    ("R6", "计算值与实测值偏差超过阈值", "Warning"),
    ("R7", "计算值必须指向一个计算运行", "Violation"),
    ("R8", "实测值必须写方法版本", "Violation"),
    ("schema", "gen-shacl 生成的形状（类型、基数、封闭）", "Violation"),
)
BASELINE = {("R5", "Warning", "obs-crude-S-meas-hist")}


@dataclass(frozen=True)
class Result:
    rule: str
    severity: str
    focus: str
    message: str


# ---------------------------------------------------------------- bad data: one defect each

Mutation = Callable[[list[Triple], Scenario], list[Triple]]


def _node(sc: Scenario, oid: str) -> NamedNode:
    return NamedNode(sc.meta.namespace + oid)


def _drop(s: str, p: str) -> Mutation:
    def f(triples: list[Triple], sc: Scenario) -> list[Triple]:
        out = [t for t in triples if not (t[0] == _node(sc, s) and t[1] == iri(p))]
        assert len(out) < len(triples), (s, p)
        return out
    return f


def _set(s: str, p: str, value: Callable[[Scenario], NamedNode | Literal]) -> Mutation:
    def f(triples: list[Triple], sc: Scenario) -> list[Triple]:
        return _drop(s, p)(triples, sc) + [(_node(sc, s), iri(p), value(sc))]
    return f


def _drop_outlet(unit: str, stream: str) -> Mutation:
    def f(triples: list[Triple], sc: Scenario) -> list[Triple]:
        t = (_node(sc, unit), iri("rfd:outlet"), _node(sc, stream))
        assert t in triples
        return [x for x in triples if x != t]
    return f


def _extra_entry(comp: str, species: str, fraction: float) -> Mutation:
    def f(triples: list[Triple], sc: Scenario) -> list[Triple]:
        e = _node(sc, f"{comp}-ebad")
        return triples + [
            (_node(sc, comp), iri("rfd:entry"), e),
            (e, iri("rdf:type"), iri("rfd:CompositionEntry")),
            (e, iri("rfd:species"), _node(sc, species)),
            (e, iri("rfd:mass_fraction"), lit(fraction)),
        ]
    return f


def _diesel_sulfur_off(sc: Scenario) -> Literal:
    calc = sc.properties["obs-diesel-S-calc-v2"].value
    (tol,) = [p.comparison_tolerance for p in sc.observable_properties.values() if p.id == "sulfur_content"]
    return lit(round(calc + 3 * tol, 3))  # type: ignore[operator]


BAD: dict[str, tuple[str, Mutation]] = {
    "R1": ("柴油硫实测值的单位写成 DEG_C", _set("obs-diesel-S-meas", "qudt:unit", lambda sc: iri("unit:DEG_C"))),
    "R2": ("柴油组成 v2 多一条 0.03 的条目，和为 1.03", _extra_entry("comp-diesel-v2", "lump-P-C30", 0.03)),
    "R3": ("HDS 漏记硫化氢出口", _drop_outlet("hds", "h2s")),
    "R4": ("柴油段起点改成 170 °C，和石脑油段重叠", _set("cutscheme-v1-diesel", "rfd:cut_start", lambda sc: lit(170.0))),
    "R5": ("石脑油收率实测改挂已被代替的 GB/T 17280-2009",
           _set("obs-naphtha-yield-meas", "sosa:usedProcedure", lambda sc: _node(sc, "gbt-17280-2009"))),
    "R6": ("柴油硫实测值改成比当前计算值高 3 倍阈值", _set("obs-diesel-S-meas", "sosa:hasSimpleResult", _diesel_sulfur_off)),
    "R7": ("精制柴油计算硫删掉 prov:wasInformedBy", _drop("obs-treated_diesel-S-calc-v2", "prov:wasInformedBy")),
    "R8": ("柴油收率实测删掉 sosa:usedProcedure", _drop("obs-diesel-yield-meas", "sosa:usedProcedure")),
}


def datasets() -> list[tuple[str, str]]:
    return [("good", "好数据")] + [(f"bad-{r}", f"坏数据 {r}：{label}") for r, (label, _) in BAD.items()]


# ---------------------------------------------------------------- how each rule checks

# SHACL constraint parameters in the order the spec lists them; sh:property and sh:path are structure, not checks
CONSTRAINTS = tuple(f"sh:{p}" for p in (
    "class", "datatype", "nodeKind", "minCount", "maxCount", "minExclusive", "minInclusive", "maxExclusive",
    "maxInclusive", "minLength", "maxLength", "pattern", "languageIn", "uniqueLang", "equals", "disjoint",
    "lessThan", "lessThanOrEquals", "not", "and", "or", "xone", "node", "qualifiedValueShape", "closed",
    "hasValue", "in", "sparql"))
_SH = PREFIXES["sh"]


def _checks(triples: list[Triple], roots: list[NamedNode]) -> dict:
    """The constraint parameters the shapes `roots` use, outermost first, and the CQ a placeholder select splices in."""
    edges: dict[object, list[tuple[NamedNode, object]]] = defaultdict(list)
    for s, p, o in triples:
        edges[s].append((p, o))
    depth: dict[str, int] = {}
    reuses = set()
    frontier, seen, d = list(roots), set(roots), 0
    while frontier:
        d += 1
        nxt = []
        for node in frontier:
            for p, o in edges[node]:
                name = "sh:" + p.value[len(_SH):] if p.value.startswith(_SH) else ""
                if name in CONSTRAINTS:
                    depth.setdefault(name, d)
                if name == "sh:select" and isinstance(o, Literal):
                    reuses.update(re.findall(r"^@@(cq\d)@@$", o.value))
                if isinstance(o, BlankNode) and o not in seen:  # shapes nest through blank nodes and RDF lists
                    seen.add(o)
                    nxt.append(o)
        frontier = nxt
    out: dict = {"constraints": sorted(depth, key=lambda c: (depth[c], CONSTRAINTS.index(c)))}
    if reuses:
        (out["reuses"],) = reuses
    return out


def rule_checks() -> dict[str, dict]:
    """Per rule id: the SHACL constraint parameters its shapes use and, for R3 / R6, the CQ whose query it reuses."""
    shape = iri("sh:NodeShape")
    out = {}
    hand = parse_turtle((ROOT / "shapes" / "rules.ttl").read_text(encoding="utf-8"))
    for s, p, o in hand:
        local = s.value.rsplit("/", 1)[-1] if isinstance(s, NamedNode) else ""
        if p == RDF_TYPE and o == shape and re.match(r"R\d-", local):
            out[local.split("-", 1)[0]] = _checks(hand, [s])
    generated = parse_turtle((ROOT / "shapes" / "generated.ttl").read_text(encoding="utf-8"))
    out["schema"] = _checks(generated, [s for s, p, o in generated if p == RDF_TYPE and o == shape])
    return out


# ---------------------------------------------------------------- validation

def shapes_turtle() -> str:
    return (ROOT / "shapes" / "generated.ttl").read_text(encoding="utf-8") + "\n" + rules_turtle()


def _tidy(message: str, namespace: str) -> str:
    """Short ids instead of IRIs, and numbers at the same 10 significant digits as every other output.

    SPARQL SUM adds in no fixed order, so the last digits of a summed value differ between runs.
    """
    message = message.replace(namespace, "")
    return re.sub(r"-?\d+\.\d+(?:[eE][-+]?\d+)?", lambda m: f"{round_sig(float(m.group()))}", message)


def validate_turtle(data_ttl: str, shapes_ttl: str, namespace: str) -> list[Result]:
    import pyshacl
    from rdflib import Graph, URIRef
    from rdflib.namespace import RDF, SH

    data = Graph().parse(data=data_ttl, format="turtle")
    shapes = Graph().parse(data=shapes_ttl, format="turtle")
    # The OWL class hierarchy is mixed into the data graph so sh:class sees e.g. MethodEdition as a Procedure.
    ont = Graph().parse(ROOT / "schema" / "generated" / "refinery_demo.owl.ttl", format="turtle")
    _, report, _ = pyshacl.validate(data, shacl_graph=shapes, ont_graph=ont, inference="none", allow_warnings=True)
    out = set()
    for r in report.subjects(RDF.type, SH.ValidationResult):
        source = report.value(r, SH.sourceShape)
        local = str(source)[len(namespace):] if isinstance(source, URIRef) and str(source).startswith(namespace) else ""
        rule = local.split("-", 1)[0] if local[:1] == "R" and local[1:2].isdigit() else "schema"
        severity = str(report.value(r, SH.resultSeverity)).rsplit("#", 1)[-1]
        focus = str(report.value(r, SH.focusNode))
        messages = sorted(_tidy(str(m), namespace) for m in report.objects(r, SH.resultMessage))
        detail = "" if rule != "schema" else f" [{report.value(r, SH.resultPath)}]"
        out.add(Result(rule, severity, focus.removeprefix(namespace), (messages[0] if messages else "") + detail))
    return sorted(out, key=lambda x: (x.rule, x.focus, x.message))


def delta(good: list[Result], bad: list[Result]) -> tuple[Counter, Counter]:
    def key(rs: list[Result]) -> Counter:
        return Counter((r.rule, r.severity, r.focus) for r in rs)
    g, b = key(good), key(bad)
    return b - g, g - b


def acceptance(results: dict[str, list[Result]]) -> list[str]:
    """Return the list of failures (empty means the matrix is as specified)."""
    failures = []
    good = {(r.rule, r.severity, r.focus) for r in results["good"]}
    if good != BASELINE:
        failures.append(f"good: expected baseline {sorted(BASELINE)}, got {sorted(good)}")
    for ds, rs in results.items():
        if ds == "good":
            continue
        rule = ds.removeprefix("bad-")
        added, removed = delta(results["good"], rs)
        foci = {(r, f) for r, _, f in added}
        if removed or len(foci) != 1 or next(iter(foci))[0] != rule:
            failures.append(f"{ds}: added {sorted(added)}, removed {sorted(removed)}")
    return failures


def matrix(results: dict[str, list[Result]]) -> dict[str, list[str]]:
    """good -> rules that fired (the baseline); bad-Rn -> rules left after subtracting the baseline."""
    out = {"good": sorted({r.rule for r in results["good"]})}
    for ds, rs in results.items():
        if ds != "good":
            added, _ = delta(results["good"], rs)
            out[ds] = sorted({r for r, _, _ in added})
    return out


def format_matrix(results: dict[str, list[Result]]) -> str:
    cols = [r for r, _, _ in RULES]
    lines = ["dataset  " + " ".join(f"{c:>6}" for c in cols)]
    for ds, rs in results.items():
        if ds == "good":
            counts = Counter((r.rule, r.severity) for r in rs)
        else:
            added, _ = delta(results["good"], rs)
            counts = Counter((r, sev) for r, sev, _ in added)
        cells = []
        for c in cols:
            n = sum(v for (rule, _), v in counts.items() if rule == c)
            sev = next((s for (rule, s) in counts if rule == c), "")
            cells.append(f"{(str(n) + sev[:1]) if n else '.':>6}")
        lines.append(f"{ds:<8} " + " ".join(cells))
    lines.append("good 行是原始结果（基线），bad 行是减去基线后的增量；V=Violation，W=Warning")
    return "\n".join(lines)
