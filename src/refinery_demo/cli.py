"""Pipeline stages behind the Makefile: data, validate, query, golden, impact, web-data."""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

from pyoxigraph import BlankNode, Literal, NamedNode, RdfFormat, Store

from .config import ROOT, code_version, load_config
from .export import mappings_json, scenario_json, write_json
from .pipeline import build_scenario
from .model import Scenario
from .rdf import PREFIXES, all_graphs, instance_triples, parse_turtle, round_sig, to_trig, to_turtle
from .validate import (BAD, RULES, Result, acceptance, datasets, format_matrix, matrix, rule_checks, shapes_turtle,
                       validate_turtle)

DATA = ROOT / "data"
OUT = DATA / "out"
GOLDEN = DATA / "golden"
WEB = ROOT / "web" / "public" / "data"
WEB_FILES = ("scenario.json", "validation.json", "store.trig", "queries.json", "mappings.json")
CQS = tuple(f"cq{i}" for i in range(1, 8))


def dataset_texts(sc: Scenario) -> dict[str, str]:
    """good -> instances graph as Turtle; bad-Rn -> the same with one defect."""
    good = instance_triples(sc)
    return {"good": to_turtle(good)} | {f"bad-{r}": to_turtle(mutate(list(good), sc)) for r, (_, mutate) in BAD.items()}


def dataset_path(ds: str) -> Path:
    return DATA / "good" / "instances.ttl" if ds == "good" else DATA / "bad" / f"{ds}.ttl"


def cmd_data(refresh_cache: bool = False) -> None:
    cfg = load_config()
    sc = build_scenario(cfg, code_version(), refresh_cache=refresh_cache)
    for ds, text in dataset_texts(sc).items():
        dataset_path(ds).parent.mkdir(parents=True, exist_ok=True)
        dataset_path(ds).write_text(text, encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "store.trig").write_text(to_trig(all_graphs(sc), cfg.namespace), encoding="utf-8")
    write_json(OUT / "scenario.json", scenario_json(sc))
    write_json(OUT / "mappings.json", mappings_json())
    good = instance_triples(sc)
    print(f"data: {len(sc.species)} species, {len(sc.compositions)} compositions, "
          f"{len(sc.properties)} property values, {len(sc.runs)} runs, {len(good)} instance triples")


def validate_texts(texts: dict[str, str], namespace: str) -> dict[str, list[Result]]:
    shapes = shapes_turtle()
    return {ds: validate_turtle(text, shapes, namespace) for ds, text in texts.items()}


def dataset_diffs(texts: dict[str, str], ns: str) -> dict[str, dict[str, list[list]]]:
    """Each dataset against good, as triples: subject and object like CQ results, predicate as a CURIE."""
    def triples(text: str) -> set:
        ts = set(parse_turtle(text))
        assert not any(isinstance(t, BlankNode) for s, _, o in ts for t in (s, o)), "diff needs IRIs, not blank nodes"
        return ts

    def rows(ts: set) -> list[list]:
        return sorted(([_short(s, ns), _curie(p), _short(o, ns)] for s, p, o in ts),
                      key=lambda r: json.dumps(r, ensure_ascii=False))

    good = triples(texts["good"])
    out = {}
    for ds, text in texts.items():
        bad = triples(text)
        out[ds] = {"removed": rows(good - bad), "added": rows(bad - good)}
    return out


def validation_json(results: dict[str, list[Result]], diffs: dict[str, dict[str, list[list]]]) -> dict:
    labels = dict(datasets())
    checks = rule_checks()
    return {
        "rules": [{"id": r, "title": t, "severity": s, **checks[r]} for r, t, s in RULES],
        "datasets": [{"id": ds, "label": labels[ds],
                      "results": [{"rule": r.rule, "severity": r.severity, "focus": r.focus, "message": r.message}
                                  for r in rs],
                      "diff": diffs[ds]}
                     for ds, rs in results.items()],
        "matrix": matrix(results),
    }


def cmd_validate() -> int:
    texts = {ds: dataset_path(ds).read_text(encoding="utf-8") for ds, _ in datasets()}
    ns = load_config().namespace
    results = validate_texts(texts, ns)
    write_json(OUT / "validation.json", validation_json(results, dataset_diffs(texts, ns)))
    print(format_matrix(results))
    failures = acceptance(results)
    for f in failures:
        print("FAIL", f)
    return 1 if failures else 0


def _curie(term: NamedNode) -> str:
    for k, base in sorted(PREFIXES.items()):
        if term.value.startswith(base):
            return f"{k}:{term.value[len(base):]}"
    raise ValueError(f"no prefix for {term.value}")


def _short(term: object, ns: str) -> object:
    if isinstance(term, NamedNode):
        v = term.value
        if v.startswith(ns):
            return v[len(ns):]
        for k, base in sorted(PREFIXES.items()):
            if v.startswith(base):
                return f"{k}:{v[len(base):]}"
        return v
    if isinstance(term, Literal):
        dt = term.datatype.value.rsplit("#", 1)[-1]
        if dt in ("double", "decimal", "float"):
            return round_sig(float(term.value))
        if dt in ("integer", "int", "long"):
            return int(term.value)
        if dt == "boolean":
            return term.value == "true"
        return term.value
    return str(term)


def query_trig(trig: str, ns: str) -> dict[str, dict]:
    store = Store()
    store.load(trig, format=RdfFormat.TRIG)
    out = {}
    for cq in CQS:
        text = (ROOT / "queries" / f"{cq}.rq").read_text(encoding="utf-8")
        solutions = store.query(text)
        names = [v.value for v in solutions.variables]  # type: ignore[union-attr]
        rows = [{n: _short(sol[n], ns) for n in names if sol[n] is not None} for sol in solutions]  # type: ignore[union-attr]
        out[cq] = {"id": cq, "vars": names, "rows": rows}
    return out


def queries_json() -> list[dict]:
    items = []
    for cq in CQS:
        text = (ROOT / "queries" / f"{cq}.rq").read_text(encoding="utf-8")
        first = text.splitlines()[0].lstrip("# ").strip()
        title, question = first.split(" ", 1)
        items.append({"id": cq, "title": title, "question": question, "sparql": text})
    return items


def cmd_query() -> int:
    results = query_trig((OUT / "store.trig").read_text(encoding="utf-8"), load_config().namespace)
    for cq, res in results.items():
        write_json(OUT / "cq" / f"{cq}.json", res)
        print(f"{cq}: {len(res['rows'])} rows")
    write_json(OUT / "queries.json", queries_json())
    return 0


def golden_files() -> list[str]:
    return [f"cq/{cq}.json" for cq in CQS] + ["validation.json"]


def cmd_golden() -> int:
    for rel in golden_files():
        (GOLDEN / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(OUT / rel, GOLDEN / rel)
    print(f"golden: copied {len(golden_files())} files into {GOLDEN}")
    return 0


def same(a: object, b: object) -> bool:
    """Golden comparison: exact structure, floats within 1e-9 relative."""
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and \
            abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def cmd_impact() -> int:
    """Compare data/out against data/golden after a rerun; differences are the change's impact."""
    changed = []
    for rel in golden_files():
        new, old = OUT / rel, GOLDEN / rel
        if not old.exists() or not same(json.loads(new.read_text()), json.loads(old.read_text())):
            changed.append(rel)
    if changed:
        print("impact: differs from golden:", ", ".join(changed))
        print("review with: git diff --no-index data/golden data/out   (then `make golden` to accept)")
        return 1
    print(f"impact: no change against golden ({len(golden_files())} files)")
    return 0


def cmd_web_data() -> int:
    WEB.mkdir(parents=True, exist_ok=True)
    for name in WEB_FILES:
        shutil.copyfile(OUT / name, WEB / name)
    print(f"web-data: copied {', '.join(WEB_FILES)} into {WEB}")
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "data":
        cmd_data(refresh_cache="--refresh-cache" in argv)
        return 0
    commands = {"validate": cmd_validate, "query": cmd_query, "golden": cmd_golden, "impact": cmd_impact,
                "web-data": cmd_web_data}
    if cmd not in commands:
        print(f"usage: python -m refinery_demo {{data,{','.join(commands)}}}", file=sys.stderr)
        return 2
    return commands[cmd]()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
