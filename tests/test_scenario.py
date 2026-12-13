"""Conservation, correction and provenance on the built scenario."""

import pytest

from refinery_demo.export import LINEAGE_PREDICATES, lineage
from refinery_demo.rdf import instance_triples, iri


def test_compositions_sum_to_one(scenario):
    for c in scenario.compositions.values():
        assert sum(e.mass_fraction for e in c.entries) == pytest.approx(1.0, abs=1e-12), c.id


def test_cut_yields_sum_to_100(scenario):
    for v in (1, 2):
        total = sum(scenario.properties[f"obs-{f}-yield-calc-v{v}"].value for f in ("naphtha", "diesel", "atm_residue"))
        assert total == pytest.approx(100.0, rel=1e-12)


@pytest.mark.parametrize("version", [1, 2])
def test_units_balance_in_every_version(scenario, version):
    m = {c.stream: c.basis_mass_kg for c in scenario.compositions.values() if c.version == version}
    m["crude"] = scenario.compositions[f"comp-crude-v{version}"].basis_mass_kg
    m["blendstock"] = scenario.compositions["comp-blendstock-v1"].basis_mass_kg  # one version, outside the crude
    assert m["naphtha"] + m["diesel"] + m["atm_residue"] == pytest.approx(m["crude"], rel=1e-12)
    assert m["treated_diesel"] + m["h2s"] == pytest.approx(m["diesel"] + m["hydrogen"], rel=1e-12)
    assert m["blended_diesel"] == pytest.approx(m["treated_diesel"] + m["blendstock"], rel=1e-12)


def test_streams_carry_current_state(scenario):
    for u in scenario.units.values():
        ins = sum(scenario.streams[s].basis_mass_kg for s in u.inlets)
        outs = sum(scenario.streams[s].basis_mass_kg for s in u.outlets)
        assert outs == pytest.approx(ins, rel=1e-12), u.id
    for s in scenario.streams.values():
        # the bought-in blendstock has one composition; everything made from the crude is at v2
        assert scenario.current_composition(s.id).version == (1 if s.id == "blendstock" else 2), s.id


@pytest.mark.parametrize("version", [1, 2])
def test_blend_mixes_by_mass_and_sulfur_adds(scenario, version):
    """The plan's formula: S = sum(m_j * S_j) / sum(m_j), with S_j read off each inlet's composition."""
    sf = {k: v.sulfur_mass_fraction for k, v in scenario.species.items()}
    run = scenario.runs[f"run-blend-v{version}"]
    inlets = [scenario.compositions[c] for c in run.used]
    assert [c.stream for c in inlets] == ["treated_diesel", "blendstock"]
    product = scenario.compositions[f"comp-blended_diesel-v{version}"]
    for sid, w in product.fractions().items():
        fed = sum(c.fractions().get(sid, 0.0) * c.basis_mass_kg for c in inlets)
        assert w * product.basis_mass_kg == pytest.approx(fed, rel=1e-12), sid

    def sulfur(c):
        return 100.0 * sum(e.mass_fraction * sf[e.species] for e in c.entries)

    expected = sum(c.basis_mass_kg * sulfur(c) for c in inlets) / sum(c.basis_mass_kg for c in inlets)
    blended = scenario.properties[f"obs-blended_diesel-S-calc-v{version}"]
    assert blended.run == run.id and blended.value == pytest.approx(expected, rel=1e-12)
    treated = scenario.properties[f"obs-treated_diesel-S-calc-v{version}"].value
    assert sulfur(inlets[0]) == pytest.approx(treated, rel=1e-12)
    assert sulfur(inlets[1]) < blended.value < treated


def test_blendstock_is_low_sulfur_diesel_from_the_library(scenario, cfg):
    """Every blendstock species boils in the diesel cut; its sulfur is a small fraction of the treated diesel's."""
    (cut,) = [c for c in cfg.cut_scheme.cuts if c.fraction_type == "diesel"]
    comp = scenario.compositions["comp-blendstock-v1"]
    assert comp.generated_by is None and comp.basis_mass_kg == cfg.blendstock.basis_mass_kg
    for e in comp.entries:
        tb = scenario.properties[scenario.species[e.species].boiling_point].value
        assert cut.cut_start <= tb < cut.cut_end, e.species
    sulfur = {e.species: e.mass_fraction for e in comp.entries if scenario.species[e.species].sulfur_mass_fraction > 0}
    assert 0 < sum(sulfur.values()) < 0.01


def test_correction_closes_the_diesel_sulfur_gap(scenario, cfg):
    p = scenario.properties
    tol = cfg.tolerance("sulfur_content")
    measured = p["obs-diesel-S-meas"].value
    assert abs(p["obs-diesel-S-calc-v1"].value - measured) > tol
    assert p["obs-diesel-S-calc-v2"].value == pytest.approx(measured, abs=1e-9)
    crude_v2 = scenario.compositions["comp-crude-v2"]
    assert crude_v2.was_revision_of == "comp-crude-v1" and scenario.is_current(crude_v2.id)
    assert not scenario.is_current("comp-crude-v1")


def test_hds_lowers_sulfur_and_hardest_species_dominates_the_rest(scenario):
    p = scenario.properties
    assert p["obs-treated_diesel-S-calc-v2"].value < p["obs-diesel-S-calc-v2"].value
    treated = scenario.compositions["comp-treated_diesel-v2"]
    s = {e.species: e.mass_fraction * scenario.species[e.species].sulfur_mass_fraction for e in treated.entries}
    assert max(s, key=s.get) == "dmdbt46"


def test_removed_sulfur_matches_the_overall_drop(scenario):
    feed, product = scenario.compositions["comp-diesel-v2"], scenario.compositions["comp-treated_diesel-v2"]
    sf = {k: v.sulfur_mass_fraction for k, v in scenario.species.items()}
    s_in = sum(e.mass_fraction * sf[e.species] for e in feed.entries) * feed.basis_mass_kg
    s_out = sum(e.mass_fraction * sf[e.species] for e in product.entries) * product.basis_mass_kg
    h2s = scenario.compositions["comp-h2s-v2"].basis_mass_kg * sf["hydrogen-sulfide"]
    assert s_in == pytest.approx(s_out + h2s, rel=1e-12)
    removed = sum(pv.value for pv in scenario.properties.values() if pv.id.endswith("-Sremoved-v2"))
    assert removed == pytest.approx(100.0 * (s_in - s_out) / s_in, rel=1e-9)


def test_every_calculated_or_measured_value_traces_back_to_the_sample(scenario):
    """Walks lineage edges (derived -> source) with a visited set, as the contract tells the frontend to."""
    edges = {}
    for e in lineage(scenario):
        edges.setdefault(e["from"], set()).add(e["to"])
    for pv in scenario.properties.values():
        if pv.origin not in ("calculated", "measured"):
            continue
        seen, todo = set(), [pv.id]
        while todo:
            n = todo.pop()
            if n not in seen:
                seen.add(n)
                todo += edges.get(n, ())
        assert "C-01" in seen, pv.id
        assert pv.origin == "calculated" or pv.procedure in seen, pv.id
        assert all(scenario.runs[r].started_at and scenario.runs[r].used for r in seen if r in scenario.runs)


def test_lineage_edges_are_rdf_triples(scenario):
    ns = scenario.meta.namespace
    triples = {(s.value, p.value, o.value) for s, p, o in instance_triples(scenario)}
    for e in lineage(scenario):
        assert (ns + e["from"], iri(LINEAGE_PREDICATES[e["predicate"]]).value, ns + e["to"]) in triples, e


def test_measured_values_cite_editions_and_roles(scenario):
    measured = [pv for pv in scenario.properties.values() if pv.origin == "measured"]
    assert {pv.procedure for pv in measured} == {"gbt-17280-2017", "gbt-17040-2019", "gbt-17040-2008"}
    assert {pv.lab for pv in measured} == {"lab-A"}


def test_edition_status_agrees_with_supersedes(scenario):
    """R5 and CQ6 read the supersedes links; the status a reader sees must say the same thing."""
    eds = scenario.method_editions
    replaced = {e.supersedes for e in eds.values() if e.supersedes}
    assert replaced <= set(eds)
    for e in eds.values():
        assert (e.status == "superseded") == (e.id in replaced), e.id


def test_chebi_ids_reach_rdf_as_xrefs(scenario):
    """Only explicit molecules carry a ChEBI id; each one is an oboInOwl:hasDbXref to the OBO IRI in the instance graph."""
    ns = scenario.meta.namespace
    triples = {(s.value, p.value, o.value) for s, p, o in instance_triples(scenario)}
    xrefs = {s.id: s.chebi_xref for s in scenario.species.values() if s.chebi_xref}
    assert xrefs["thiophene"] == "CHEBI:30856"
    for sid, curie in xrefs.items():
        assert scenario.species[sid].kind == "molecule", sid
        assert (ns + sid, iri("oboInOwl:hasDbXref").value, iri(curie).value) in triples, sid
