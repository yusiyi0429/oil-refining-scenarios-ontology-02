"""The serialized artifacts: validation matrix, CQ golden results, export contract, determinism."""

import json
from pathlib import Path

import jsonschema
import pytest
from pyoxigraph import NamedNode, RdfFormat, Store

from refinery_demo.cli import (GOLDEN, dataset_diffs, dataset_texts, query_trig, queries_json, same,
                               validate_texts, validation_json)
from refinery_demo.config import ROOT, load_config
from refinery_demo.export import mappings_json, scenario_json
from refinery_demo.pipeline import build_scenario
from refinery_demo.rdf import all_graphs, instance_triples, iri, to_trig, to_turtle
from refinery_demo.validate import RULES, acceptance, rule_checks, shapes_turtle, validate_turtle

SCHEMA = json.loads((Path(__file__).parent / "contract.schema.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def trig(scenario):
    return to_trig(all_graphs(scenario), scenario.meta.namespace)


@pytest.fixture(scope="module")
def validation(scenario):
    return validate_texts(dataset_texts(scenario), scenario.meta.namespace)


@pytest.fixture(scope="module")
def diffs(scenario):
    return dataset_diffs(dataset_texts(scenario), scenario.meta.namespace)


def test_validation_matrix_meets_contract(validation):
    assert acceptance(validation) == []


def test_generated_shapes_are_live(scenario):
    """The schema column is empty on every dataset; show the gen-shacl shapes would fire if something broke them."""
    ns = scenario.meta.namespace
    good = dataset_texts(scenario)["good"]
    broken = good + f"\n<{ns}diesel> <{ns}not_in_schema> 1 .\n<{ns}obs-diesel-S-meas> <{ns}origin> \"guessed\" .\n"
    results = validate_turtle(broken, shapes_turtle(), ns)
    assert {(r.rule, r.focus) for r in results if r.rule == "schema"} == {("schema", "diesel"), ("schema", "obs-diesel-S-meas")}


@pytest.mark.parametrize("cq", [f"cq{i}" for i in range(1, 8)])
def test_queries_match_golden(trig, scenario, cq):
    result = query_trig(trig, scenario.meta.namespace)[cq]
    golden = json.loads((GOLDEN / "cq" / f"{cq}.json").read_text(encoding="utf-8"))
    assert same(result, golden)


def test_validation_matches_golden(validation, diffs):
    golden = json.loads((GOLDEN / "validation.json").read_text(encoding="utf-8"))
    assert same(validation_json(validation, diffs), golden)


def test_r3_covers_the_blender(scenario):
    """Drop the blendstock inlet and R3 reports the blender: its balance counts the mass from outside the crude."""
    ns = scenario.meta.namespace
    inlet = (NamedNode(ns + "blender"), iri("rfd:inlet"), NamedNode(ns + "blendstock"))
    good = instance_triples(scenario)
    assert inlet in good
    results = validate_turtle(to_turtle([t for t in good if t != inlet]), shapes_turtle(), ns)
    assert {(r.rule, r.focus) for r in results if r.rule == "R3"} == {("R3", "blender")}


def test_cq7_path_reaches_the_sample_from_the_blended_diesel(trig, scenario):
    """CQ7's property path, started at the blended diesel's current sulfur, walks back to sample C-01."""
    text = (ROOT / "queries" / "cq7.rq").read_text(encoding="utf-8")
    start = "rfd:obs-treated_diesel-S-calc-v2"
    assert start in text
    store = Store()
    store.load(trig, format=RdfFormat.TRIG)
    rows = store.query(text.replace(start, "rfd:obs-blended_diesel-S-calc-v2"))
    nodes = {sol["node"].value.removeprefix(scenario.meta.namespace) for sol in rows}  # type: ignore[union-attr]
    assert {"run-blend-v2", "comp-treated_diesel-v2", "comp-blendstock-v1", "run-hds-v2", "comp-crude-v1",
            "C-01"} <= nodes


def test_rule_checks_read_the_shapes():
    """The 校验 page says how each rule checks: R1 with SHACL Core, R3 / R6 with the CQ5 / CQ4 query spliced in."""
    checks = rule_checks()
    assert set(checks) == {r for r, _, _ in RULES}
    assert checks["R1"] == {"constraints": ["sh:or", "sh:hasValue"]}
    assert checks["R3"] == {"constraints": ["sh:sparql"], "reuses": "cq5"}
    assert checks["R6"] == {"constraints": ["sh:sparql"], "reuses": "cq4"}
    assert "reuses" not in checks["R5"] and "sh:closed" in checks["schema"]["constraints"]


def test_each_bad_dataset_differs_from_good(diffs):
    assert diffs["good"] == {"removed": [], "added": []}
    assert set(diffs) == {"good"} | {f"bad-R{i}" for i in range(1, 9)}
    for ds, diff in diffs.items():
        assert ds == "good" or diff["removed"] or diff["added"], ds


def test_diff_names_the_changed_triple(diffs):
    """bad-R6 moves one literal: the measured diesel sulfur, from the good value to the bad one."""
    (old,), (new,) = diffs["bad-R6"]["removed"], diffs["bad-R6"]["added"]
    assert old[:2] == new[:2] == ["obs-diesel-S-meas", "sosa:hasSimpleResult"]
    assert new[2] > old[2]


def conforms(instance: object, definition: str) -> None:
    jsonschema.validate(instance, {**SCHEMA, "$ref": f"#/$defs/{definition}"})


def test_exports_follow_contract(scenario, validation, diffs):
    conforms(scenario_json(scenario), "scenario")
    conforms(validation_json(validation, diffs), "validation")
    conforms(queries_json(), "queries")
    conforms(mappings_json(), "mappings")


def test_mapping_curies_expand():
    """Every CURIE the web shows as a link expands through the table's own curie map."""
    data = mappings_json()
    for row in data["mappings"]:
        for key in ("subject_id", "predicate_id", "object_id", "mapping_justification"):
            if row[key].startswith("TODO-verify:"):
                assert key == "object_id"
                continue
            assert row[key].split(":", 1)[0] in data["curie_map"], row[key]


def test_scenario_references_resolve(scenario):
    data = scenario_json(scenario)
    ids = {o["id"] for k, v in data.items() if isinstance(v, list) and k != "lineage" for o in v}
    for pv in data["properties"]:
        assert pv["subject"] in ids and pv.get("run", pv["subject"]) in ids
    for c in data["compositions"]:
        assert {e["species"] for e in c["entries"]} <= ids
    measured = [pv for pv in data["properties"] if pv["origin"] == "measured"]
    assert all(pv["procedure"] in {m["id"] for m in data["method_editions"]} for pv in measured)


def test_export_carries_each_versions_stream_masses(scenario):
    """The web shows any composition version; that version's stream masses must balance and the current ones match the streams.

    A stream with no composition of that version (the bought-in blendstock) keeps its own mass, as the web reads it.
    """
    data = scenario_json(scenario)
    streams = {s["id"]: s for s in data["streams"]}
    for version in {c["version"] for c in data["compositions"]}:
        mass = {s: v["basis_mass_kg"] for s, v in streams.items()}
        mass |= {c["stream"]: c["basis_mass_kg"] for c in data["compositions"] if c["version"] == version}
        for u in data["units"]:
            ins, outs = sum(mass[s] for s in u["inlets"]), sum(mass[s] for s in u["outlets"])
            assert outs == pytest.approx(ins, rel=1e-9), (version, u["id"])
    for c in data["compositions"]:
        if c["is_current"]:
            assert c["basis_mass_kg"] == streams[c["stream"]]["basis_mass_kg"]


def test_same_seed_gives_identical_bytes(scenario, trig):
    again = build_scenario(load_config(), code_version="test")
    assert to_trig(all_graphs(again), again.meta.namespace) == trig
    assert json.dumps(scenario_json(again), ensure_ascii=False) == json.dumps(scenario_json(scenario), ensure_ascii=False)
    assert dataset_texts(again) == dataset_texts(scenario)
