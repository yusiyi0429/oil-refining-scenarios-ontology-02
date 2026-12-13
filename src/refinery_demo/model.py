"""The typed in-memory model. Field names match docs/contract.md and the LinkML slot names.

Every object has a globally unique `id`; its IRI is namespace + id. `Scenario` is the single
registry the calculations write into and both serializers (RDF, JSON) read from.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

Origin = Literal["measured", "calculated", "reference", "estimated"]
Unit = Literal["PERCENT", "DEG_C"]
RunKind = Literal["cut", "hds", "blend", "correction"]


@dataclass(frozen=True)
class Species:
    id: str
    kind: Literal["molecule", "lump"]
    label: str
    formula: str
    molar_mass: float
    sulfur_mass_fraction: float
    smiles: str
    approximate: bool
    boiling_point: str  # PropertyValue id
    inchikey: str | None = None
    cas: str | None = None
    chebi_xref: str | None = None  # CURIE, e.g. CHEBI:30856
    series: str | None = None
    carbon_number: int | None = None
    representative_smiles: str | None = None


@dataclass(frozen=True)
class CrudeSample:
    id: str
    label: str
    received_on: str
    lab: str
    analyst: str


@dataclass(frozen=True)
class Stream:
    id: str
    label: str
    fraction_type: str
    basis_mass_kg: float
    generated_by: str | None = None
    from_sample: str | None = None


@dataclass(frozen=True)
class Entry:
    species: str
    mass_fraction: float


@dataclass(frozen=True)
class Composition:
    id: str
    stream: str
    version: int
    entries: tuple[Entry, ...]
    basis_mass_kg: float  # mass of the stream in this version (100 kg crude basis)
    was_revision_of: str | None = None
    generated_by: str | None = None

    def fractions(self) -> dict[str, float]:
        return {e.species: e.mass_fraction for e in self.entries}


@dataclass(frozen=True)
class PropertyValue:
    id: str
    subject: str
    property: str
    value: float
    unit: Unit
    origin: Origin
    procedure: str | None = None
    run: str | None = None
    lab: str | None = None
    date: str | None = None


@dataclass(frozen=True)
class CalculationRun:
    id: str
    kind: RunKind
    used: tuple[str, ...]
    generated: tuple[str, ...]
    started_at: str
    agent: str
    code_version: str


@dataclass(frozen=True)
class ProcessUnit:
    id: str
    unit_type: Literal["CDU", "HDS", "BLENDER"]
    inlets: tuple[str, ...]
    outlets: tuple[str, ...]


@dataclass(frozen=True)
class Cut:
    fraction_type: str
    cut_start: float | None
    cut_end: float | None


@dataclass(frozen=True)
class CutScheme:
    id: str
    version: int
    illustrative: bool
    cuts: tuple[Cut, ...]


@dataclass(frozen=True)
class Product:
    species: str
    nu: int


@dataclass(frozen=True)
class ReactionRule:
    id: str
    version: int
    applies_to: str  # series code or species id; a species id wins over its series
    reactant: str
    products: tuple[Product, ...]
    h2_nu: int
    conversion: float
    illustrative: bool = True


@dataclass(frozen=True)
class MethodEdition:
    id: str
    label: str
    status: Literal["current", "superseded", "withdrawn"]
    source: str
    supersedes: str | None = None


@dataclass(frozen=True)
class ObservableProperty:
    id: str
    label: str
    unit: Unit
    comparison_tolerance: float | None = None


@dataclass(frozen=True)
class DataSource:
    id: str
    label: str


@dataclass(frozen=True)
class Meta:
    seed: int
    code_version: str
    generated_at: str
    namespace: str
    agent: str
    disclaimers: tuple[str, ...]


# Registry collections in export order. The attribute name is the scenario.json key.
COLLECTIONS: dict[type, str] = {
    Species: "species",
    Stream: "streams",
    Composition: "compositions",
    PropertyValue: "properties",
    CalculationRun: "runs",
    ProcessUnit: "units",
    CutScheme: "cut_schemes",
    ReactionRule: "reaction_rules",
    MethodEdition: "method_editions",
    CrudeSample: "samples",
    ObservableProperty: "observable_properties",
    DataSource: "data_sources",
}


@dataclass
class Scenario:
    meta: Meta
    species: dict[str, Species] = field(default_factory=dict)
    streams: dict[str, Stream] = field(default_factory=dict)
    compositions: dict[str, Composition] = field(default_factory=dict)
    properties: dict[str, PropertyValue] = field(default_factory=dict)
    runs: dict[str, CalculationRun] = field(default_factory=dict)
    units: dict[str, ProcessUnit] = field(default_factory=dict)
    cut_schemes: dict[str, CutScheme] = field(default_factory=dict)
    reaction_rules: dict[str, ReactionRule] = field(default_factory=dict)
    method_editions: dict[str, MethodEdition] = field(default_factory=dict)
    samples: dict[str, CrudeSample] = field(default_factory=dict)
    observable_properties: dict[str, ObservableProperty] = field(default_factory=dict)
    data_sources: dict[str, DataSource] = field(default_factory=dict)

    def add(self, *objects: object) -> None:
        """Register objects. Ids share one IRI namespace, so a repeated id is an error."""
        for obj in objects:
            oid = obj.id  # type: ignore[attr-defined]
            if self.get(oid) is not None:
                raise ValueError(f"duplicate id {oid!r}")
            getattr(self, COLLECTIONS[type(obj)])[oid] = obj

    def get(self, oid: str) -> object | None:
        for name in COLLECTIONS.values():
            found = getattr(self, name).get(oid)
            if found is not None:
                return found
        return None

    def is_current(self, comp_id: str) -> bool:
        """A composition is current until another version revises it."""
        return all(c.was_revision_of != comp_id for c in self.compositions.values())

    def current_composition(self, stream_id: str) -> Composition:
        (comp,) = [c for c in self.compositions.values() if c.stream == stream_id and self.is_current(c.id)]
        return comp
