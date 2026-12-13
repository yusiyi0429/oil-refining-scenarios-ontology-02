from __future__ import annotations

import re
import sys
from datetime import (
    date,
    datetime,
    time
)
from decimal import Decimal
from enum import Enum
from typing import (
    Any,
    ClassVar,
    Literal,
    Optional,
    Union
)

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    SerializationInfo,
    SerializerFunctionWrapHandler,
    field_validator,
    model_serializer
)


metamodel_version = "1.12.0"
version = "0.1.0"


class ConfiguredBaseModel(BaseModel):
    model_config = ConfigDict(
        serialize_by_alias = True,
        validate_by_name = True,
        validate_assignment = True,
        validate_default = True,
        extra = "forbid",
        arbitrary_types_allowed = True,
        use_enum_values = True,
        strict = False,
    )





class LinkMLMeta(RootModel):
    root: dict[str, Any] = {}
    model_config = ConfigDict(frozen=True)

    def __getattr__(self, key:str):
        return getattr(self.root, key)

    def __getitem__(self, key:str):
        return self.root[key]

    def __setitem__(self, key:str, value):
        self.root[key] = value

    def __contains__(self, key:str) -> bool:
        return key in self.root


linkml_meta = LinkMLMeta({'default_prefix': 'rfd',
     'default_range': 'string',
     'description': '合成原油从分子组成到常压切割、示意加氢脱硫、按质量调和的小流程。槽名与 docs/contract.md 的 JSON '
                    '字段同名， slot_uri 给出 RDF 谓词。所有实例数据都是合成的。',
     'id': 'https://example.org/refinery-demo',
     'imports': ['linkml:types'],
     'license': 'CC-BY-4.0',
     'name': 'refinery_demo',
     'prefixes': {'linkml': {'prefix_prefix': 'linkml',
                             'prefix_reference': 'https://w3id.org/linkml/'},
                  'oboInOwl': {'prefix_prefix': 'oboInOwl',
                               'prefix_reference': 'http://www.geneontology.org/formats/oboInOwl#'},
                  'prov': {'prefix_prefix': 'prov',
                           'prefix_reference': 'http://www.w3.org/ns/prov#'},
                  'qudt': {'prefix_prefix': 'qudt',
                           'prefix_reference': 'http://qudt.org/schema/qudt/'},
                  'rdfs': {'prefix_prefix': 'rdfs',
                           'prefix_reference': 'http://www.w3.org/2000/01/rdf-schema#'},
                  'rfd': {'prefix_prefix': 'rfd',
                          'prefix_reference': 'https://example.org/refinery-demo/'},
                  'skos': {'prefix_prefix': 'skos',
                           'prefix_reference': 'http://www.w3.org/2004/02/skos/core#'},
                  'sosa': {'prefix_prefix': 'sosa',
                           'prefix_reference': 'http://www.w3.org/ns/sosa/'},
                  'unit': {'prefix_prefix': 'unit',
                           'prefix_reference': 'http://qudt.org/vocab/unit/'}},
     'source_file': 'schema/refinery_demo.yaml',
     'title': '炼油场景本体 demo（分子层面 · 工艺流程 · 出处）'} )

class OriginEnum(str, Enum):
    """
    性质值的来源：measured 实测，calculated 计算，reference 查表，estimated 估算
    """
    measured = "measured"
    calculated = "calculated"
    reference = "reference"
    estimated = "estimated"


class EditionStatusEnum(str, Enum):
    """
    方法版本状态：current 现行，superseded 被新版全部代替，withdrawn 废止且没有新版
    """
    current = "current"
    superseded = "superseded"
    withdrawn = "withdrawn"


class UnitTypeEnum(str, Enum):
    """
    装置类型：CDU 常压蒸馏，HDS 加氢脱硫，BLENDER 调和
    """
    CDU = "CDU"
    HDS = "HDS"
    BLENDER = "BLENDER"


class RunKindEnum(str, Enum):
    """
    计算运行类型：cut 切割，hds 加氢脱硫，blend 调和，correction 校正
    """
    cut = "cut"
    hds = "hds"
    blend = "blend"
    correction = "correction"



class Thing(ConfiguredBaseModel):
    """
    所有对象的抽象基类：id 和 label
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'abstract': True, 'from_schema': 'https://example.org/refinery-demo'})

    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Species(Thing):
    """
    组分。分子式、摩尔质量、硫质量分数由 RDKit 从 SMILES 算出；沸点走 PropertyValue。
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'abstract': True, 'from_schema': 'https://example.org/refinery-demo'})

    formula: Optional[str] = Field(default=None, description="""分子式，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    molar_mass: Optional[float] = Field(default=None, description="""摩尔质量，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species'], 'unit': {'ucum_code': 'g/mol'}} })
    sulfur_mass_fraction: Optional[float] = Field(default=None, description="""硫质量分数（0–1），由分子式算出""", ge=0, le=1, json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    series: Optional[str] = Field(default=None, description="""同系物，SKOS 概念 rfd:series-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    carbon_number: Optional[int] = Field(default=None, description="""碳数""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    approximate: Optional[bool] = Field(default=None, description="""物性是否近似：集总的物性取自代表分子，为真""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    representation: Optional[str] = Field(default=None, description="""分子表示方法，SKOS 概念 rfd:representation-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    boiling_point: Optional[str] = Field(default=None, description="""正常沸点的性质值""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class DefinedMolecule(Species):
    """
    显式分子
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    smiles: Optional[str] = Field(default=None, description="""显式分子的 SMILES""", json_schema_extra = { "linkml_meta": {'domain_of': ['DefinedMolecule']} })
    inchikey: Optional[str] = Field(default=None, description="""显式分子的 InChIKey，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['DefinedMolecule']} })
    cas: Optional[str] = Field(default=None, description="""显式分子的 CAS 号，chemicals 库按 InChIKey 查到""", json_schema_extra = { "linkml_meta": {'domain_of': ['DefinedMolecule']} })
    chebi_xref: Optional[str] = Field(default=None, description="""ChEBI 里 InChIKey 相同的条目（obo:CHEBI_<编号>），只作交叉引用。谓词用 oboInOwl:hasDbXref 而不用 skos:exactMatch：显式分子是个体、ChEBI 条目是类，SKOS 映射属性会把两边都推成 skos:Concept""", json_schema_extra = { "linkml_meta": {'domain_of': ['DefinedMolecule'], 'slot_uri': 'oboInOwl:hasDbXref'} })
    formula: Optional[str] = Field(default=None, description="""分子式，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    molar_mass: Optional[float] = Field(default=None, description="""摩尔质量，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species'], 'unit': {'ucum_code': 'g/mol'}} })
    sulfur_mass_fraction: Optional[float] = Field(default=None, description="""硫质量分数（0–1），由分子式算出""", ge=0, le=1, json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    series: Optional[str] = Field(default=None, description="""同系物，SKOS 概念 rfd:series-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    carbon_number: Optional[int] = Field(default=None, description="""碳数""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    approximate: Optional[bool] = Field(default=None, description="""物性是否近似：集总的物性取自代表分子，为真""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    representation: Optional[str] = Field(default=None, description="""分子表示方法，SKOS 概念 rfd:representation-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    boiling_point: Optional[str] = Field(default=None, description="""正常沸点的性质值""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class MolecularLump(Species):
    """
    集总：同系物 × 碳数的一格；物性取自代表分子，近似
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    representative_smiles: Optional[str] = Field(default=None, description="""集总代表分子的 SMILES""", json_schema_extra = { "linkml_meta": {'domain_of': ['MolecularLump']} })
    formula: Optional[str] = Field(default=None, description="""分子式，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    molar_mass: Optional[float] = Field(default=None, description="""摩尔质量，RDKit 从 SMILES 算出""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species'], 'unit': {'ucum_code': 'g/mol'}} })
    sulfur_mass_fraction: Optional[float] = Field(default=None, description="""硫质量分数（0–1），由分子式算出""", ge=0, le=1, json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    series: Optional[str] = Field(default=None, description="""同系物，SKOS 概念 rfd:series-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    carbon_number: Optional[int] = Field(default=None, description="""碳数""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    approximate: Optional[bool] = Field(default=None, description="""物性是否近似：集总的物性取自代表分子，为真""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    representation: Optional[str] = Field(default=None, description="""分子表示方法，SKOS 概念 rfd:representation-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    boiling_point: Optional[str] = Field(default=None, description="""正常沸点的性质值""", json_schema_extra = { "linkml_meta": {'domain_of': ['Species']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class CrudeSample(Thing):
    """
    原油样品（合成），记收样日期、实验室和分析员；实验室和分析员只用角色名
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    received_on: Optional[date] = Field(default=None, description="""收样日期""", json_schema_extra = { "linkml_meta": {'domain_of': ['CrudeSample']} })
    lab: Optional[str] = Field(default=None, description="""实验室（角色名）""", json_schema_extra = { "linkml_meta": {'domain_of': ['CrudeSample', 'PropertyValue']} })
    analyst: Optional[str] = Field(default=None, description="""分析员（角色名）""", json_schema_extra = { "linkml_meta": {'domain_of': ['CrudeSample']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Stream(Thing):
    """
    物流：一股物料，质量按每加工 100 kg 原油计；质量和生成它的运行取当前组成版本
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    fraction_type: Optional[str] = Field(default=None, description="""馏分类型，SKOS 概念 rfd:fraction-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Cut']} })
    basis_mass_kg: Optional[float] = Field(default=None, description="""质量，kg，以每加工 100 kg 原油为基准""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Composition']} })
    from_sample: Optional[str] = Field(default=None, description="""原油物流来自的样品""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream']} })
    generated_by: Optional[str] = Field(default=None, description="""生成它的计算运行""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Composition'], 'slot_uri': 'prov:wasGeneratedBy'} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Composition(Thing):
    """
    某物流某一版的组成；按版本存，不覆盖
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    of_stream: Optional[str] = Field(default=None, description="""这版组成所属的物流""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition']} })
    version: Optional[int] = Field(default=None, description="""版本号，从 1 起""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition', 'CutScheme', 'ReactionRule']} })
    is_current: Optional[bool] = Field(default=None, description="""是否当前版本：没有更新的版本修订它""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition']} })
    basis_mass_kg: Optional[float] = Field(default=None, description="""质量，kg，以每加工 100 kg 原油为基准""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Composition']} })
    was_revision_of: Optional[str] = Field(default=None, description="""这版组成修订的上一版""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition'], 'slot_uri': 'prov:wasRevisionOf'} })
    generated_by: Optional[str] = Field(default=None, description="""生成它的计算运行""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Composition'], 'slot_uri': 'prov:wasGeneratedBy'} })
    entry: Optional[list[str]] = Field(default=None, description="""组成里的各条""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class CompositionEntry(Thing):
    """
    组成里的一条：一个组分和它的质量分数
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    species: Optional[str] = Field(default=None, description="""组分""", json_schema_extra = { "linkml_meta": {'domain_of': ['CompositionEntry', 'ReactionProduct']} })
    mass_fraction: Optional[float] = Field(default=None, description="""质量分数（0–1）""", ge=0, le=1, json_schema_extra = { "linkml_meta": {'domain_of': ['CompositionEntry']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class ObservableProperty(Thing):
    """
    可观测性质（硫含量、收率、正常沸点、脱除硫）；R6 的对照阈值挂在这里
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sosa:ObservableProperty',
         'from_schema': 'https://example.org/refinery-demo'})

    unit: Optional[str] = Field(default=None, description="""QUDT 单位（unit:PERCENT 或 unit:DEG_C）""", json_schema_extra = { "linkml_meta": {'domain_of': ['ObservableProperty', 'PropertyValue'], 'slot_uri': 'qudt:unit'} })
    comparison_tolerance: Optional[float] = Field(default=None, description="""计算值和实测值的允许偏差，绝对值，单位同性质本身（R6、CQ4）""", json_schema_extra = { "linkml_meta": {'domain_of': ['ObservableProperty']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class PropertyValue(Thing):
    """
    一个性质值：实测、计算、查表或估算，用 origin 区分
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sosa:Observation',
         'from_schema': 'https://example.org/refinery-demo',
         'rules': [{'postconditions': {'slot_conditions': {'procedure': {'name': 'procedure',
                                                                         'required': True}}},
                    'preconditions': {'slot_conditions': {'origin': {'equals_string': 'measured',
                                                                     'name': 'origin'}}}}]})

    subject: Optional[str] = Field(default=None, description="""性质值描述的对象：物流或组分""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue'], 'slot_uri': 'sosa:hasFeatureOfInterest'} })
    property: Optional[str] = Field(default=None, description="""性质值对应的可观测性质""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue'], 'slot_uri': 'sosa:observedProperty'} })
    value: Optional[float] = Field(default=None, description="""数值，单位见 unit""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue'], 'slot_uri': 'sosa:hasSimpleResult'} })
    unit: Optional[str] = Field(default=None, description="""QUDT 单位（unit:PERCENT 或 unit:DEG_C）""", json_schema_extra = { "linkml_meta": {'domain_of': ['ObservableProperty', 'PropertyValue'], 'slot_uri': 'qudt:unit'} })
    origin: Optional[OriginEnum] = Field(default=None, description="""值从哪来：实测、计算、查表或估算""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue']} })
    procedure: Optional[str] = Field(default=None, description="""实测值用的方法版本；查表或估算值的数据源""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue'], 'slot_uri': 'sosa:usedProcedure'} })
    run: Optional[str] = Field(default=None, description="""计算值所在的计算运行""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue'], 'slot_uri': 'prov:wasInformedBy'} })
    lab: Optional[str] = Field(default=None, description="""实验室（角色名）""", json_schema_extra = { "linkml_meta": {'domain_of': ['CrudeSample', 'PropertyValue']} })
    date: Optional[date] = Field(default=None, description="""测定日期""", json_schema_extra = { "linkml_meta": {'domain_of': ['PropertyValue']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Procedure(Thing):
    """
    性质值依据的流程：测试方法版本或数据源
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'abstract': True, 'from_schema': 'https://example.org/refinery-demo'})

    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class MethodEdition(Procedure):
    """
    测试方法的一个版本
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    status: Optional[EditionStatusEnum] = Field(default=None, description="""方法版本的状态""", json_schema_extra = { "linkml_meta": {'domain_of': ['MethodEdition']} })
    supersedes: Optional[str] = Field(default=None, description="""这一版全部代替的旧版本""", json_schema_extra = { "linkml_meta": {'domain_of': ['MethodEdition']} })
    source: Optional[str] = Field(default=None, description="""核对这条方法版本的一手来源和核对日期""", json_schema_extra = { "linkml_meta": {'domain_of': ['MethodEdition']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class DataSource(Procedure):
    """
    查表或估算物性的数据源（chemicals 库的方法名、JOBACK、系列内插值）
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class ProcessUnit(Thing):
    """
    装置：进出它的物流
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    unit_type: Optional[UnitTypeEnum] = Field(default=None, description="""装置类型""", json_schema_extra = { "linkml_meta": {'domain_of': ['ProcessUnit']} })
    inlet: Optional[list[str]] = Field(default=None, description="""进装置的物流""", json_schema_extra = { "linkml_meta": {'domain_of': ['ProcessUnit']} })
    outlet: Optional[list[str]] = Field(default=None, description="""出装置的物流""", json_schema_extra = { "linkml_meta": {'domain_of': ['ProcessUnit']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class CutScheme(Thing):
    """
    切割方案：按正常沸点把组分分到各馏分；切割点是示意值
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    version: Optional[int] = Field(default=None, description="""版本号，从 1 起""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition', 'CutScheme', 'ReactionRule']} })
    illustrative: Optional[bool] = Field(default=None, description="""参数是否为示意值""", json_schema_extra = { "linkml_meta": {'domain_of': ['CutScheme', 'ReactionRule']} })
    cut: Optional[list[str]] = Field(default=None, description="""切割方案的各段""", json_schema_extra = { "linkml_meta": {'domain_of': ['CutScheme']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Cut(Thing):
    """
    切割方案里的一段：馏分类型和起止沸点（°C，左闭右开）
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    fraction_type: Optional[str] = Field(default=None, description="""馏分类型，SKOS 概念 rfd:fraction-<代码>""", json_schema_extra = { "linkml_meta": {'domain_of': ['Stream', 'Cut']} })
    cut_start: Optional[float] = Field(default=None, description="""本段起始沸点，°C，含；首段为空""", json_schema_extra = { "linkml_meta": {'domain_of': ['Cut']} })
    cut_end: Optional[float] = Field(default=None, description="""本段终止沸点，°C，不含；末段为空""", json_schema_extra = { "linkml_meta": {'domain_of': ['Cut']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class ReactionRule(Thing):
    """
    示意转化规则（直接脱硫路径）；转化率是合成参数
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    version: Optional[int] = Field(default=None, description="""版本号，从 1 起""", json_schema_extra = { "linkml_meta": {'domain_of': ['Composition', 'CutScheme', 'ReactionRule']} })
    applies_to: Optional[str] = Field(default=None, description="""系列概念（rfd:series-<代码>）或组分""", json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionRule']} })
    reactant: Optional[str] = Field(default=None, description="""反应物组分""", json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionRule']} })
    product: Optional[list[str]] = Field(default=None, description="""反应产物：组分和化学计量数""", json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionRule']} })
    h2_nu: Optional[int] = Field(default=None, description="""每个反应物分子消耗的氢气分子数""", json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionRule']} })
    conversion: Optional[float] = Field(default=None, description="""转化率（0–1），合成参数""", ge=0, le=1, json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionRule']} })
    illustrative: Optional[bool] = Field(default=None, description="""参数是否为示意值""", json_schema_extra = { "linkml_meta": {'domain_of': ['CutScheme', 'ReactionRule']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class ReactionProduct(Thing):
    """
    反应式右边的一项：产物组分和化学计量数
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    species: Optional[str] = Field(default=None, description="""组分""", json_schema_extra = { "linkml_meta": {'domain_of': ['CompositionEntry', 'ReactionProduct']} })
    nu: Optional[int] = Field(default=None, description="""化学计量数""", json_schema_extra = { "linkml_meta": {'domain_of': ['ReactionProduct']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class Agent(Thing):
    """
    执行计算运行的软件代理
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'prov:SoftwareAgent',
         'from_schema': 'https://example.org/refinery-demo'})

    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


class CalculationRun(Thing):
    """
    一次计算运行（prov:Activity）
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/refinery-demo'})

    kind: Optional[RunKindEnum] = Field(default=None, description="""运行类型""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun']} })
    used: Optional[list[str]] = Field(default=None, description="""运行用到的输入：组成、规则、实测值等""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun'], 'slot_uri': 'prov:used'} })
    generated: Optional[list[str]] = Field(default=None, description="""运行生成的组成和性质值""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun'], 'slot_uri': 'prov:generated'} })
    started_at: Optional[datetime ] = Field(default=None, description="""运行开始时间，取自配置，保证可复现""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun'], 'slot_uri': 'prov:startedAtTime'} })
    agent: Optional[str] = Field(default=None, description="""执行运行的软件代理""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun'], 'slot_uri': 'prov:wasAssociatedWith'} })
    code_version: Optional[str] = Field(default=None, description="""运行时管线代码的 git 短哈希""", json_schema_extra = { "linkml_meta": {'domain_of': ['CalculationRun']} })
    id: str = Field(default=..., description="""对象标识；IRI 是 rfd 命名空间加 id""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing']} })
    label: Optional[str] = Field(default=None, description="""显示名称""", json_schema_extra = { "linkml_meta": {'domain_of': ['Thing'], 'slot_uri': 'rdfs:label'} })


# Model rebuild
# see https://pydantic-docs.helpmanual.io/usage/models/#rebuilding-a-model
Thing.model_rebuild()
Species.model_rebuild()
DefinedMolecule.model_rebuild()
MolecularLump.model_rebuild()
CrudeSample.model_rebuild()
Stream.model_rebuild()
Composition.model_rebuild()
CompositionEntry.model_rebuild()
ObservableProperty.model_rebuild()
PropertyValue.model_rebuild()
Procedure.model_rebuild()
MethodEdition.model_rebuild()
DataSource.model_rebuild()
ProcessUnit.model_rebuild()
CutScheme.model_rebuild()
Cut.model_rebuild()
ReactionRule.model_rebuild()
ReactionProduct.model_rebuild()
Agent.model_rebuild()
CalculationRun.model_rebuild()
