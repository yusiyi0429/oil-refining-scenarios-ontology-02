"""Atom balance of every HDS reaction, explicit and lump, counted with RDKit."""

from collections import Counter

import pytest
from rdkit import Chem

from refinery_demo.calc import rule_for
from refinery_demo.species import mol_props


def atoms(smiles: str, times: int = 1) -> Counter:
    mol = Chem.AddHs(Chem.MolFromSmiles(smiles))
    return Counter({a: n * times for a, n in Counter(x.GetSymbol() for x in mol.GetAtoms()).items()})


def test_plan_formulas():
    expected = {"c1ccsc1": "C4H4S", "c1ccc2sccc2c1": "C8H6S", "c1ccc2c(c1)sc1ccccc12": "C12H8S",
                "Cc1cccc2c1sc1c(C)cccc12": "C14H12S", "CCCC": "C4H10", "CCc1ccccc1": "C8H10",
                "c1ccc(-c2ccccc2)cc1": "C12H10", "Cc1cccc(-c2cccc(C)c2)c1": "C14H14", "[H][H]": "H2", "S": "H2S"}
    for smiles, formula in expected.items():
        assert mol_props(smiles)[0] == formula


def test_sulfur_fraction_uses_periodic_table():
    _, mw, w_s, _ = mol_props("c1ccsc1")
    assert w_s == pytest.approx(Chem.GetPeriodicTable().GetAtomicWeight("S") / mw)


def test_explicit_rules_balance_atoms(scenario):
    for rule in scenario.reaction_rules.values():
        sp = scenario.species
        left = atoms(sp[rule.reactant].smiles) + atoms("[H][H]", rule.h2_nu)
        right = sum((atoms(sp[p.species].smiles, p.nu) for p in rule.products), Counter())
        assert left == right, rule.id


def test_every_sulfur_species_desulfurizes_with_atom_balance(scenario):
    """Lump cells use their series' rule; product = the series' desulfurized lump at the same carbon number."""
    from refinery_demo.species import build_library

    lib = build_library()
    rules = list(scenario.reaction_rules.values())
    sulfur = [s for s in lib.species.values() if s.sulfur_mass_fraction > 0 and s.series]  # H2S has no series
    assert {s.id for s in sulfur} == set(lib.product_of)
    for s in sulfur:
        rule = rule_for(s, rules)
        product = lib.species[lib.product_of[s.id]]
        assert atoms(s.smiles) + atoms("[H][H]", rule.h2_nu) == atoms(product.smiles) + atoms("S"), s.id
        h2, h2s = lib.species["dihydrogen"].molar_mass, lib.species["hydrogen-sulfide"].molar_mass
        assert product.molar_mass == pytest.approx(s.molar_mass + rule.h2_nu * h2 - h2s, rel=1e-12)


def test_conversions_ordered(scenario):
    conv = {r.id: r.conversion for r in scenario.reaction_rules.values()}
    assert conv["hds-thiophene"] > conv["hds-bt"] > conv["hds-dbt"] > conv["hds-46dmdbt"]
