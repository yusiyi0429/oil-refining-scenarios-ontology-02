# 炼油场景本体 demo 设计方案（分子层面 · 工艺流程 · 可视化）

Dec 13, 2026 · @于斯一

## 目标与边界

这个 demo 用一条合成的“原油 → 分子组成 → 常压切割 → 加氢脱硫 → 产品”小流程，证明三件事：分子层面能进本体，工艺计算的每个结果都能追到出处，规则能拦住错数据。

要证明的：

1. **分子层面**：原油和每股物流都表示成“分子或分子集总 × 质量分数”；馏分物性由分子组成算出，再和合成的实测值对照。
2. **工艺流程**：装置、物流、切割点都在本体里；每次计算是一次带出处的活动（PROV-O），结果能追到输入、规则版本和时间。
3. **可视化**：流程图、分子组成矩阵、出处链、校验报告四个视图。

明确不做（界面和讲解里也这样说）：

- 不做反应动力学和严格分离模拟：加氢只用示意转化规则，切割只按沸点分配。
- 不声称复现任何商业软件的分子表示方法：分子表示做成可替换的接口，SOL 等方法留作开放问题。
- 所有组成和实测值都是合成的，文档、界面、截图都标“合成数据”。

| 范围 | 内容 |
| --- | --- |
| M0 | 本体与 LinkML 源、合成原油、按沸点切割、3 条 SHACL、3 条 SPARQL 能力问题 |
| v1 | 加氢脱硫、物料平衡、出处链、四个视图的界面 |

## 场景与能力问题

场景是一个合成原油样品从分析到出产品的全过程，七个能力问题决定本体建到多细：答不出的问题就是模型缺口。

故事线：

1. **样品与实测**：实验室收到合成原油样品 C-01，做实沸点（TBP）切割和各馏分的硫含量测定，得到“合成实测值”，每个值带方法版本、实验室和日期。
2. **分子组成**：给 C-01 一份合成的分子组成，由显式分子和“类型 × 碳数”集总组成；每个组分有分子式、正常沸点、硫质量分数。
3. **常压切割**：按切割点把组分分配到石脑油、柴油、常压渣油三股物流，算出各段收率和硫含量。
4. **计算与实测对照**：计算值和实测值的偏差超过阈值时，提示“分子组成需要校正”。demo 只提示，不做分子重构求解。
5. **加氢脱硫**：柴油里的含硫组分按示意转化规则转成烃和 H₂S，算出产品硫含量和物料平衡。
6. **出处**：每次实测、计算、转化都是一次 PROV 活动，任何一个值都能追回样品、规则版本和时间。

| # | 能力问题 | 依赖的模型部分 |
| --- | --- | --- |
| CQ1 | 柴油馏分硫含量是多少？是实测还是计算？计算用了哪版组成、哪版规则？ | 性质、测量与计算、PROV |
| CQ2 | 柴油馏分里哪几个组分贡献了大部分硫？ | 分子组成、组分硫质量分数 |
| CQ3 | 加氢后硫降了多少，降低来自哪些组分的转化？ | 转化规则、转化记录 |
| CQ4 | 哪些馏分的计算值和实测值偏差超过阈值？ | 测量与计算对照 |
| CQ5 | 哪个装置的物料不平衡？ | 装置、物流、物料平衡 |
| CQ6 | 哪些实测值用了已被代替的方法版本？ | 测试方法字典（复用 LinkML 练习） |
| CQ7 | 某个产品性质值能追到哪个样品、哪个实验室、哪次计算？ | PROV 链 |

## 本体架构与标准复用

结论：自建的只有五个模块；出处、观测、单位、词表和数据集说明直接用现成标准；EMMO、CHAMEO、OntoCAPE、ChEBI 只写映射，不导入。这样一天跑得通；被问到“和上层本体怎么对齐”时，有一张映射表可以直接打开。

```mermaid
flowchart TB
  subgraph ALIGN ["上层与领域本体：只写映射，不导入"]
    EMMO["EMMO 1.0.1<br/>上层：物质、性质、过程"]
    CHAMEO["CHAMEO<br/>表征：样品与测试流程"]
    ONTOCAPE["OntoCAPE<br/>工艺：装置与物流"]
    CHEBI["ChEBI<br/>分子：只记 ID"]
  end
  subgraph TBOX ["demo 概念层（LinkML 源，自建）"]
    M1["组分与分子表示<br/>显式分子<br/>同系物×碳数集总"]
    M2["物流与组成<br/>物流、馏分<br/>组成按版本存"]
    M3["性质与测量<br/>实测、计算、查表<br/>单位与方法版本"]
    M4["工艺<br/>装置、切割方案<br/>示意转化规则"]
    M5["出处<br/>计算运行<br/>输入、输出、时间"]
  end
  STD["直接用的标准词表<br/>PROV-O：出处<br/>SOSA：一次实测或计算<br/>QUDT：单位与量纲<br/>SKOS：同系物、馏分类型<br/>DCAT 3：标为合成数据"]
  ABOX["实例层：合成数据（ABox）<br/>样品 C-01：合成原油<br/>组成 v1、v2：校正后出新版本<br/>实测值：带方法版本与实验室<br/>计算运行：切割、加氢、混合<br/>规则版本：切割方案、转化规则"]
  ALIGN -.-|"SSSOM 映射：closeMatch / broadMatch"| TBOX
  TBOX -->|"直接用这些术语"| STD
  TBOX ---|"实例化（rdf:type）"| ABOX
  style TBOX stroke-width:2px
  style ALIGN stroke-dasharray: 4 4
```

*图：本体分层。自建五个模块，标准词表直接用，上层本体只写映射。*

| 标准 | 用法 | demo 里用到的部分 | 依据 |
| --- | --- | --- | --- |
| PROV-O | 直接用 | Activity、Entity、Agent；used、wasGeneratedBy、wasInformedBy、wasRevisionOf | W3C 推荐标准，2013-04-30 |
| SOSA | 直接用 | Observation、hasFeatureOfInterest、observedProperty、hasSimpleResult、usedProcedure | W3C 推荐标准（SSN），2017-10-19 |
| QUDT | 直接用 | 单位 IRI，如 unit:DEG\_C、unit:PERCENT（LinkML 练习里用过） | qudt.org；用的是哪一版，在仓库里记下 |
| SKOS | 直接用 | 同系物、馏分类型、分子表示方法（显式 / MTHS / SOL）三个概念方案 | W3C 推荐标准，2009-08-18 |
| DCAT 3 | 直接用 | 合成数据集的说明和许可，标明“合成” | W3C 推荐标准，2024-08-22 |
| EMMO 1.0.1 | 只写映射 | 物质、性质、过程的顶层类 | w3id.org/emmo/1.0.1，CC BY 4.0 |
| CHAMEO | 只写映射 | 样品、表征流程 | Del Nostro 等，Applied Ontology 2022 |
| OntoCAPE | 只写映射 | 装置、物流（类名动手前在源文件里核对） | Morbach 等，Comput. Chem. Eng. 2009 |
| ChEBI | 只记 ID | 显式分子的外部编号 | ID 从 ChEBI 或 OLS 查到再填，不凭记忆写 |

四个设计点：

- **不导入 EMMO，只写映射**。EMMO 是一整套 OWL 2 DL 体系，导入后推理开销和命名规矩都要跟着它走；demo 只需要说清“我的类对应它的哪个类”。映射写成一张 SSSOM 表（`mappings/refinery-demo.sssom.tsv`），每行至少有 subject\_id、predicate\_id（skos:closeMatch 或 skos:broadMatch）、object\_id、mapping\_justification（手工映射填 semapv:ManualMappingCuration）。EMMO 的类 IRI 是不透明编号，按 prefLabel 查准再填。
- **实测和计算都是 sosa:Observation**。SOSA 对 Observation 的定义本来就包括“估算或计算”一个性质值，所以两者用同一个类、用 origin 区分。SOSA 规范的对齐模块把 Observation 放在 prov:Activity 之下；demo 不导入对齐模块，但按这个关系连出处：计算值用 prov:wasInformedBy 指向它所在的计算运行，实测值用 sosa:usedProcedure 指向方法版本。
- **概念层和实例分开存**。生成的 OWL、SHACL、映射、实例数据各放一个 named graph；查询默认只查实例图，换 schema 时只替换概念层那几个图。
- **LinkML 源是唯一的源头**。改 schema 后重新生成 OWL、SHACL、JSON Schema、Pydantic，再对现有实例跑一遍 SHACL 和全部能力问题查询，和上一版的结果对比（脚本见“技术架构与仓库结构”）。

## 核心模型

模型分五块：组分与分子表示、物流与组成、性质与测量、工艺、出处。分子表示是一个接口：demo 实现“显式分子”和“同系物 × 碳数集总”两种，SOL 留作扩展。

| 类 | 含义 | 关键槽 | 对齐 |
| --- | --- | --- | --- |
| Species（抽象） | 组分 | formula、molar\_mass、sulfur\_mass\_fraction（由分子式算出）；沸点这类查表物性走 PropertyValue | — |
| DefinedMolecule | 显式分子 | smiles、inchikey、cas、chebi\_xref | ChEBI（只记 ID，不导入） |
| MolecularLump | 集总：同系物 × 碳数的一格 | scheme、homologous\_series、carbon\_number、representative | MTHS 矩阵的一格 |
| CrudeSample | 原油样品 | sample\_id、received\_on、lab | CHAMEO 的样品概念（closeMatch） |
| Stream / Fraction | 物流 / 馏分 | basis\_mass、cut、fraction\_type | OntoCAPE 的物流概念（类名待核对） |
| Composition | 某物流某一版的组成 | entries（species、mass\_fraction）、version、is\_current | — |
| PropertyValue | 一个性质值：实测、计算或查表 | subject、property、value、unit、origin、method\_edition、calculation\_run | sosa:Observation；method\_edition → sosa:usedProcedure；calculation\_run → prov:wasInformedBy；unit → qudt:unit |
| ProcessUnit | 装置 | unit\_type（CDU / HDS）、inlets、outlets | OntoCAPE 的装置概念（类名待核对） |
| CutScheme | 切割方案 | cuts（cut\_start、cut\_end）、version | — |
| ReactionRule | 示意转化规则 | applies\_to、products、conversion、h2\_per\_mol、version | — |
| CalculationRun | 一次计算运行：切割、加氢或混合 | used、started\_at、agent、code\_version | prov:Activity |

三个建模决定：

- **实测、计算、参考值是同一种 PropertyValue**，用 origin 区分（measured / calculated / reference），各自指向出处：实测指向方法版本，计算指向计算运行，参考值指向数据源。对照查询（CQ4）只比较同一对象、同一性质的两类值。
- **组成按版本存，不覆盖**：校正后的组成是新版本，用 prov:wasRevisionOf 指向旧版本，is\_current 标出当前版本。
- **集总的物性取自它的代表分子**，界面上标“近似”。换成 SOL 只需新增一个 Species 子类和对应的计算插件，PropertyValue、出处和校验规则都不用改。

LinkML 骨架（示意，生成前先跑一遍 linkml-lint；命名空间换成你自己的）：

```yaml
id: https://example.org/refinery-demo
name: refinery_demo
version: 0.1.0
prefixes:
  rfd: https://example.org/refinery-demo/
  prov: http://www.w3.org/ns/prov#
  sosa: http://www.w3.org/ns/sosa/
  qudt: http://qudt.org/schema/qudt/
default_prefix: rfd
classes:
  Species:
    abstract: true
    slots: [formula, molar_mass, normal_boiling_point, sulfur_mass_fraction]
  DefinedMolecule:
    is_a: Species
    slots: [smiles, inchikey, cas, chebi_xref]
  MolecularLump:
    is_a: Species
    slots: [scheme, homologous_series, carbon_number, representative]
  CompositionEntry:
    slots: [species, mass_fraction]
  PropertyValue:
    class_uri: sosa:Observation
    slots: [subject, property, value, unit, origin, method_edition, calculation_run]
    rules:
      - preconditions:
          slot_conditions:
            origin: {equals_string: measured}
        postconditions:
          slot_conditions:
            method_edition: {required: true}
  CalculationRun:
    class_uri: prov:Activity
    slots: [used, generated, started_at, code_version]
```

上面这条 rules 会进 JSON Schema，但不会进生成的 SHACL（LinkML 练习里已经验证过这一点），所以第 7 节对应的 SHACL 要手写。

## 合成数据与分子库

结论：组分库约 60 个，由两部分组成：十来个显式分子（含硫分子、它们的加氢产物、H2 和 H2S），加一张 8 个同系物 × 7 个碳数的集总网格。由分子式算得出的物性直接存；查表或估算的物性走 PropertyValue 并记数据源。所有数字由一个固定随机种子的脚本生成，数据集在 DCAT 说明里标为合成。

**显式分子**（SMILES 和分子式已用 RDKit 核过）

| 组分 | SMILES | 分子式 | 用途 |
| --- | --- | --- | --- |
| 噻吩 | `c1ccsc1` | C4H4S | 石脑油段的含硫代表 |
| 苯并噻吩 | `c1ccc2sccc2c1` | C8H6S | 柴油轻端的含硫代表 |
| 二苯并噻吩（DBT） | `c1ccc2c(c1)sc1ccccc12` | C12H8S | 柴油含硫 |
| 4,6-二甲基二苯并噻吩（4,6-DMDBT） | `Cc1cccc2c1sc1c(C)cccc12` | C14H12S | 公认难脱的硫，用来回答“加氢后剩下的硫是谁” |
| 正丁烷 | `CCCC` | C4H10 | 噻吩的加氢产物 |
| 乙苯 | `CCc1ccccc1` | C8H10 | 苯并噻吩的加氢产物 |
| 联苯 | `c1ccc(-c2ccccc2)cc1` | C12H10 | DBT 直接脱硫的产物 |
| 3,3'-二甲基联苯 | `Cc1cccc(-c2cccc(C)c2)c1` | C14H14 | 4,6-DMDBT 直接脱硫的产物 |
| 氢气、硫化氢 | `[H][H]`、`S` | H2、H2S | 加氢的原料和产物 |

**集总网格**：碳数取 C6 到 C30、步长 4，共 7 行；每格用一个代表分子决定物性。代表分子只用来算物性，不等于这一格就是这个分子，界面上标“近似”。

| 系列 | 代表分子（n 为碳数） | 起始碳数 |
| --- | --- | --- |
| 正构烷烃 P | `'C' * n` | C6 |
| 异构烷烃 I | `'CC(C)' + 'C' * (n - 3)`，2-甲基烷烃 | C6 |
| 环烷 N | `'C' * (n - 6) + 'C1CCCCC1'`，烷基环己烷 | C6 |
| 单环芳烃 A1 | `'C' * (n - 6) + 'c1ccccc1'`，烷基苯 | C6 |
| 双环芳烃 A2 | `'C' * (n - 10) + 'c1ccc2ccccc2c1'`，烷基萘 | C10 |
| 噻吩类 T | `'C' * (n - 4) + 'c1cccs1'` | C6 |
| 苯并噻吩类 BT | `'C' * (n - 8) + 'c1ccc2sccc2c1'` | C10 |
| 二苯并噻吩类 DBT | `'C' * (n - 12) + 'c1ccc2c(c1)sc1ccccc12'` | C14，这一格直接用显式的 4,6-DMDBT |

八个模板在 C14 上已用 RDKit 解析过，分子式都对。

**物性从哪来**

| 物性 | 来源 | 存法 |
| --- | --- | --- |
| 分子式、摩尔质量、硫质量分数 | RDKit 从 SMILES 算：`rdMolDescriptors.CalcMolFormula`、`Descriptors.MolWt`；S 的原子量取 `Chem.GetPeriodicTable().GetAtomicWeight('S')`，不手写常数 | 组分的直接属性 |
| 正常沸点 | `chemicals` 库：`CAS_from_any('InChIKey=…')` 找 CAS，`Tb_methods(cas)` 列出有哪些数据源，`Tb(cas, method=…)` 取值；返回单位是 K，入库换成 °C | PropertyValue，origin 为 reference，usedProcedure 记数据源名 |
| 只有估算值 | 数据源里只剩 `JOBACK`（基团贡献法） | 同上，origin 改为 estimated |
| 完全查不到 | 同一系列里按碳数线性插值 | origin 为 estimated，procedure 记 series\_interpolation |

数据源先用非 JOBACK 的，用了哪个就记哪个。实测 4,6-DMDBT 只查到 COMMON\_CHEMISTRY 和 JOBACK 两个来源，这类分子要在界面上看得出来源不同。

**合成原油 C-01**

- 组成：碳数分布用一条平滑曲线，乘以各系列份额，含硫系列按目标总硫缩放，最后归一化到 1。曲线形状、系列份额、目标总硫都是合成参数，写在 `config/crude_C01.yaml`，不代表任何真实原油。
- 合成实测值：用组成 v1 算出切割收率和各段硫含量，再加上固定种子的噪声，当作实验室结果。实沸点蒸馏挂 GB/T 17280-2017，硫含量挂 GB/T 17040-2019。故意让柴油段硫的偏差超过阈值，用来演示“对照、校正、出组成 v2”。
- 另放一条用 GB/T 17040-2008 测的旧记录，用来触发“方法版本已被代替”的警告。
- 实验室和分析员用 lab-A、analyst-1 这类角色名，不写真人。
- 坏数据单独放 `data/bad/`，每份只坏一处，对应“约束与查询”里的一条规则，和 LinkML 练习的做法一样。

**方法版本字典**：复用 LinkML 练习里核过的 7 条记录（GB/T 6536、ASTM D86、GB/T 17040、ASTM D4294 各版），再加实沸点蒸馏这几条：

| 记录 | 状态 | 查证来源 |
| --- | --- | --- |
| GB/T 17280-2017《原油蒸馏标准试验方法 15-理论塔板蒸馏柱》 | 现行；2017-12-29 发布，2018-07-01 实施 | ndls.org.cn、chinesestandard.net |
| GB/T 17280-2009 | 已作废，现行为 2017 版 | chinesestandard.net |
| GB/T 17280-1998 | 2009-11-01 废止 | ndls.org.cn |
| ASTM D2892-24 | 现行，2024-05-01 | ndls.org.cn 的关联标准记录 |

GB/T 17280 和 ASTM D2892 之间的采用关系没查到，记录里留空，规则也不要求这一项。

## 工艺计算

结论：只做三种计算：按沸点切割、示意加氢脱硫、按质量混合。每一步是一次计算运行，输入的组成版本、规则版本和代码版本都记下来。不做反应动力学和严格精馏，这一点写进界面和 README。

```mermaid
flowchart LR
  FEED["原油 C-01<br/>合成组成 v1<br/>显式分子 + 集总"] --> CDU["常压蒸馏<br/>运行 run-cut<br/>切割方案 v1"]
  CDU --> DIESEL["直馏柴油<br/>收率、硫含量<br/>来自 run-cut"]
  DIESEL --> HDS["加氢脱硫<br/>运行 run-hds<br/>转化规则 v1"]
  HDS --> PROD["精制柴油<br/>收率、硫含量<br/>来自 run-hds"]
  CDU --> NAPH["石脑油<br/>来自 run-cut"]
  CDU --> AR["常压渣油<br/>来自 run-cut"]
  H2["氢气<br/>按化学计量消耗"] --> HDS
  HDS --> H2S["硫化氢<br/>来自 run-hds"]
  MEAS["实测值（合成）<br/>TBP 收率、硫含量"] -.-|对照| DIESEL
```

*图：工艺流程。每股物流的性质都由一次计算运行生成，能追回组成版本和规则版本；切割点、转化率都是示意参数，不代表真实装置。*

**按沸点切割（run-cut）**

- 组分的正常沸点落在某一段的 \[cut\_start, cut\_end) 里，就整份分到这一段。这是理想切割，不考虑相邻馏分的重叠。
- 收率 y\_k = Σ w\_i（i 属于第 k 段）；馏分内组成 = w\_i / y\_k；馏分硫含量 S\_k = Σ w\_i·s\_i / y\_k，s\_i 是组分的硫质量分数。
- 切割点用示意值，比如石脑油到 180 °C、柴油 180–350 °C、常压渣油 350 °C 以上，写在 CutScheme v1 里并标“示意”。
- 想更真实时，给每个切割点加一个重叠宽度，沸点靠近切割点的组分按比例分到两边；模型不用改，CutScheme 多一个参数。

**示意加氢脱硫（run-hds）**

| 规则 | 反应（直接脱硫路径） | 转化率 |
| --- | --- | --- |
| hds-thiophene | C4H4S + 4 H2 → C4H10 + H2S | 合成参数，四条里最高 |
| hds-bt | C8H6S + 3 H2 → C8H10 + H2S | 合成参数 |
| hds-dbt | C12H8S + 2 H2 → C12H10 + H2S | 合成参数 |
| hds-46dmdbt | C14H12S + 2 H2 → C14H14 + H2S | 合成参数，四条里最低 |

四条反应的原子守恒已用 RDKit 核过。

- 每个含硫组分：物质的量 n\_i = w\_i·m / M\_i，反应量 r\_i = X\_i·n\_i，产物按化学计量生成，耗氢 = ν(H2)·r\_i。
- 集总网格里的含硫格按所属系列套同一条规则；产物记成该系列的“脱硫产物”集总，摩尔质量按化学计量算：M(产物) = M(原料) + ν·M(H2) − M(H2S)，沸点沿用原料那一格，标“近似”。
- 转化率按“噻吩类 > 苯并噻吩类 > 二苯并噻吩类 > 4,6-DMDBT”的顺序设合成值，只用来演示“加氢后剩下的硫是谁”，不是动力学结果。

**混合（run-blend，可选）**：两股柴油按质量混合，硫含量按质量线性加和：S = Σ m\_j·S\_j / Σ m\_j。硫的质量本身可加，所以不需要调和指数。

**物料平衡**：每个装置记下进出各股物流的基准质量（以 100 kg 原油计）。CDU 进出相等由切割本身保证，HDS 由化学计量保证；SHACL 的 R3 再按 0.1% 的相对误差独立查一遍，防止代码改坏。

**计算与实测对照**：同一物流、同一性质既有计算值又有实测值时，偏差超过阈值就给警告（R6）。阈值是合成参数；真实场景应换成方法标准给的再现性。demo 演示到“提示校正”为止：把原油组成里沸点落在柴油段的含硫组分按比例缩放、再归一化，生成组成 v2（prov:wasRevisionOf v1），重跑两次计算，新旧结果并存。

**出处怎么记**：每次运行是一个 CalculationRun（prov:Activity），prov:used 指向组成、切割方案、转化规则的具体版本；生成的物流和组成用 prov:wasGeneratedBy 指回运行；计算值用 prov:wasInformedBy 指回运行；运行的 code\_version 记 git 提交号。下一节的 CQ7 就是沿这些边，从精制柴油的硫一路走回样品 C-01，已在测试数据上跑通。

## 约束与查询

结论：8 条 SHACL 规则加 7 个能力问题查询。下面列出的规则和查询片段已在 pySHACL 0.40.2、pyoxigraph 0.5.14 上跑过：好数据零报错，8 份坏数据各只触发对应的那一条。gen-shacl 生成的形状（类型、基数、封闭）照常一起跑，这 8 条手写在 `shapes/rules.ttl`。

| # | 规则 | 写法 | 级别 | 测试用的坏数据 |
| --- | --- | --- | --- | --- |
| R1 | 性质和单位对得上：硫含量用 unit:PERCENT，温度用 unit:DEG\_C | sh:or + sh:hasValue | Violation | 柴油硫的单位写成 DEG\_C |
| R2 | 一个组成版本的质量分数之和为 1，容差 1e-6 | SHACL-SPARQL，子查询求和 | Violation | 多一条 0.03 的条目，和为 1.03 |
| R3 | 每个装置进出质量平衡，相对误差不超过 0.1% | SHACL-SPARQL，两个子查询 | Violation | HDS 漏记硫化氢出口 |
| R4 | 同一切割方案里区间不重叠 | SHACL-SPARQL | Violation | 柴油段起点改成 170 °C |
| R5 | 实测用的方法版本已被代替 | SHACL-SPARQL，沿 supersedes 查 | Warning | 一条用 GB/T 17280-2009 测的收率 |
| R6 | 计算值与实测值偏差超过阈值 | SHACL-SPARQL | Warning | 柴油硫实测改成 1.45，计算值 1.20 |
| R7 | 计算值必须指向一个计算运行 | sh:or + sh:class | Violation | 删掉 prov:wasInformedBy |
| R8 | 实测值必须写方法版本 | sh:or + sh:minCount，是 LinkML 条件规则的手写版 | Violation | 删掉 sosa:usedProcedure |

R2 和 R5 的写法（其余几条结构相同）：

```turtle
@prefix sh:   <http://www.w3.org/ns/shacl#> .
@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .
@prefix owl:  <http://www.w3.org/2002/07/owl#> .
@prefix rfd:  <https://example.org/refinery-demo/> .
@prefix sosa: <http://www.w3.org/ns/sosa/> .

# SPARQL 约束里用到的前缀要先用 sh:declare 声明
rfd:prefixes a owl:Ontology ;
  sh:declare [ sh:prefix "rfd" ; sh:namespace "https://example.org/refinery-demo/"^^xsd:anyURI ] ,
             [ sh:prefix "sosa" ; sh:namespace "http://www.w3.org/ns/sosa/"^^xsd:anyURI ] .

rfd:R2-CompositionSum a sh:NodeShape ;
  sh:targetClass rfd:Composition ;
  sh:sparql [
    a sh:SPARQLConstraint ;
    sh:message "质量分数之和为 {?total}，应为 1" ;
    sh:prefixes rfd:prefixes ;
    sh:select """
      SELECT $this ?total WHERE {
        { SELECT $this (SUM(?w) AS ?total) WHERE {
            $this rfd:entry ?e . ?e rfd:mass_fraction ?w .
          } GROUP BY $this }
        FILTER (ABS(?total - 1.0) > 0.000001)
      }""" ] .

rfd:R5-SupersededEdition a sh:NodeShape ;
  sh:targetClass sosa:Observation ;
  sh:severity sh:Warning ;
  sh:sparql [
    a sh:SPARQLConstraint ;
    sh:message "方法版本 {?edition} 已被 {?newer} 代替" ;
    sh:prefixes rfd:prefixes ;
    sh:select """
      SELECT $this ?edition ?newer WHERE {
        $this sosa:usedProcedure ?edition .
        ?newer rfd:supersedes ?edition .
      }""" ] .
```

- 子查询要把 $this 一起投影出来，否则预绑定的焦点节点传不进去。
- R6 的阈值挂在性质上（`rfd:comparison_tolerance`），以后换成方法标准的再现性，只改数据，不改规则。
- R3、R6 的 SPARQL 和 CQ5、CQ4 是同一段，放在 `queries/` 里只写一份，构建时拼进 shapes，免得两处改得不一样。

**能力问题查询**（CQ1、CQ2、CQ6、CQ7 已在测试数据上跑通）

CQ1：柴油的硫含量，实测和计算各是多少、出处是什么。

```sparql
PREFIX rfd:  <https://example.org/refinery-demo/>
PREFIX sosa: <http://www.w3.org/ns/sosa/>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX qudt: <http://qudt.org/schema/qudt/>
SELECT ?origin ?value ?unit ?procedure ?run WHERE {
  ?obs sosa:hasFeatureOfInterest rfd:diesel ;
       sosa:observedProperty rfd:sulfur_content ;
       rfd:origin ?origin ;
       sosa:hasSimpleResult ?value ;
       qudt:unit ?unit .
  OPTIONAL { ?obs sosa:usedProcedure ?procedure }
  OPTIONAL { ?obs prov:wasInformedBy ?run }
}
```

CQ2：柴油里的硫主要来自哪些组分。累计到 80% 的截断在 Python 里做。

```sparql
PREFIX rfd: <https://example.org/refinery-demo/>
SELECT ?species ?share WHERE {
  { SELECT (SUM(?w0 * ?s0) AS ?total) WHERE {
      rfd:comp-diesel-v1 rfd:entry ?e0 .
      ?e0 rfd:species ?sp0 ; rfd:mass_fraction ?w0 .
      ?sp0 rfd:sulfur_mass_fraction ?s0 } }
  rfd:comp-diesel-v1 rfd:entry ?e .
  ?e rfd:species ?species ; rfd:mass_fraction ?w .
  ?species rfd:sulfur_mass_fraction ?s .
  FILTER (?s > 0)
  BIND (?w * ?s / ?total AS ?share)
} ORDER BY DESC(?share)
```

CQ6：哪些实测用了已被代替的版本，现行的是哪一版（沿代替链走到头）。

```sparql
PREFIX rfd:  <https://example.org/refinery-demo/>
PREFIX sosa: <http://www.w3.org/ns/sosa/>
SELECT ?obs ?edition ?current WHERE {
  ?obs sosa:usedProcedure ?edition .
  ?current rfd:supersedes+ ?edition .
  FILTER NOT EXISTS { ?newer rfd:supersedes ?current }
}
```

CQ7：精制柴油的计算硫含量能追到哪些运行、版本和样品。

```sparql
PREFIX rfd:  <https://example.org/refinery-demo/>
PREFIX prov: <http://www.w3.org/ns/prov#>
SELECT DISTINCT ?node WHERE {
  rfd:obs-hdt-S-calc
    (prov:wasInformedBy|prov:used|prov:wasGeneratedBy|rfd:of_stream|rfd:from_sample)+ ?node .
}
```

测试数据上它返回了两次运行、两个组成版本、切割方案、转化规则、原油物流和样品 C-01。属性路径只给节点，界面要画链时，再查一遍这些节点之间的边。

其余三个：CQ3（加氢前后各组分的硫变化）是两个组成版本按组分对齐相减，在 Python 里算完写回 PropertyValue 再查；CQ4 就是 R6 的查询体去掉 $this；CQ5 就是 R3 的查询体。

## 可视化界面

结论：一个页面，四个视图加一个查询页，围绕“点一个值，看它从哪来”组织。v1 推荐做成静态站：Python 管线把结果导出成 JSON 和 Turtle，前端用 React Flow 和 ECharts 画图，浏览器里用 Oxigraph 的 WebAssembly 版直接跑 SPARQL，不用维护后端。

| 视图 | 回答的问题 | 组件与交互 |
| --- | --- | --- |
| 流程图 | 物流怎么走，每股物流的性质是多少 | 装置和物流节点（@xyflow/react），装置少，坐标手写；点物流弹出性质卡，计算值和实测值并排，带来源标记 |
| 分子组成矩阵 | 硫在哪些组分里，加氢后剩下的是谁（CQ2、CQ3） | 同系物 × 碳数热力图（ECharts heatmap）；可切物流（原油、柴油、精制柴油）和组成版本（v1、v2）；点格子看代表分子和物性来源，“近似”格有标记 |
| 出处链 | 这个数是怎么来的（CQ1、CQ7） | 从选中的值往回展开：计算值、运行、组成版本或规则版本、样品；用 Cytoscape.js 自带的 breadthfirst 布局，不另配布局库 |
| 校验报告 | 数据哪里不对（R1–R8） | 按 Violation 和 Warning 分组的列表；点一条定位到对象；好数据和坏数据一键切换 |
| 查询页 | 能力问题怎么查 | CQ1–CQ7 预置查询，可改可跑；结果表里的对象可以点回前面的视图 |

交互约定：

- 视图之间联动：在流程图里点柴油，矩阵切到柴油，出处链显示柴油硫的那条链。
- 值的来源用形状区分（实测、计算、查表、估算四种标记），颜色只留给警告和违规。
- 用你的 Yoshi 设计系统：橙色强调色每屏只给一个需要注意的东西，比如超过阈值的那个偏差。
- “合成数据、示意参数、不含动力学”的声明放在页头，不藏在 README 里。

三种做法：

| 方案 | 构成 | 好处 | 代价 |
| --- | --- | --- | --- |
| A 纯 Python | Streamlit + pyoxigraph + pySHACL + RDKit | 一种语言，出图最快 | 流程图交互弱，很难做成你的视觉风格；要常驻一个服务 |
| B 前后端分离 | FastAPI + Vite/React + @xyflow/react + ECharts | 交互和视觉最好，SHACL 能在线重跑 | 两套代码、两处部署，工作量最大 |
| C 静态站 | 管线导出 JSON、Turtle 和预先算好的校验报告；前端 Vite/React + @xyflow/react + ECharts + Cytoscape.js + oxigraph（npm 包，WebAssembly） | 没有后端，任何静态托管都能放；SPARQL 在浏览器里真跑 | SHACL 不在浏览器跑，报告是构建时算好的；改数据要重跑管线 |

推荐：M0 不做界面，用脚本出两三张图（组成矩阵、出处链）放进幻灯片；v1 用方案 C。C 保留了交互和真查询，又没有后端要维护，也最能体现你在前端和视觉上的长处。

版本：2026-12-13 在 npm 上查到的最新版是 @xyflow/react 13.1.0、echarts 6.1.0、cytoscape 3.35.1、oxigraph 0.5.14，用 package-lock 锁住。React Flow 13 是新的大版本，照它当前的文档写，别照旧教程。oxigraph 的 npm 说明写明它编译成 WebAssembly，可在 Node 18+ 和现代浏览器里用，浏览器里要先 `await init()`。

## 技术架构与仓库结构

结论：一个 Python 包加一个可选的前端，一条 `make` 链从 LinkML 源走到能部署的静态页。生成物都能删掉重建；手写的只有 `schema/`、`config/`、`vocab/`、`mappings/`、`shapes/rules.ttl`、`queries/` 和代码。

```text
refinery-demo/
├── schema/refinery_demo.yaml          # LinkML 源，唯一源头
├── config/crude_C01.yaml              # 合成参数：碳数分布、系列份额、目标总硫、切割点、转化率、对照阈值
├── vocab/*.ttl                        # SKOS：同系物、馏分类型、分子表示方法
├── mappings/refinery-demo.sssom.tsv   # 对 EMMO、CHAMEO、OntoCAPE 的映射
├── shapes/
│   ├── generated.ttl                  # gen-shacl 生成，不手改
│   └── rules.ttl                      # 手写的 R1–R8
├── queries/cq1.rq … cq7.rq            # 能力问题；R3、R6 也从这里取 SPARQL
├── src/refinery_demo/
│   ├── species.py                     # 组分库：SMILES → 分子式、摩尔质量、硫；沸点查表
│   ├── crude.py                       # 合成原油组成与合成实测值
│   ├── calc.py                        # 切割、加氢、混合；每步产出一个 CalculationRun
│   ├── rdf.py                         # 写 RDF，按 named graph 分开
│   └── validate.py                    # pySHACL 跑好数据和坏数据，输出规则 × 坏数据矩阵
├── data/                              # 生成物：good/、bad/、out/*.json
├── tests/
├── web/                               # 方案 C 的前端
└── Makefile
```

`make` 链：

1. `make gen`：`gen-owl`、`gen-shacl`、`gen-json-schema`、`gen-pydantic` 从 LinkML 源生成概念层、形状、JSON Schema 和 Pydantic 模型。
2. `make data`：组分库 → 合成原油 → 切割 → 加氢 → 写 RDF。Python 里的对象用生成的 Pydantic 模型，写 RDF 之前就把类型错误挡掉。
3. `make validate`：pySHACL 跑好数据（应零违规）和每份坏数据（应只触发对应规则），输出矩阵，格式和 LinkML 练习的矩阵一样。
4. `make query`：pyoxigraph 装入各 named graph，跑 CQ1–CQ7，结果存成 golden JSON。
5. `make impact`：改 schema 后重跑 1–4，把新的校验矩阵和查询结果跟 golden 对比；差异就是这次改动对现有数据和下游查询的影响。
6. `make web`：导出前端要的 JSON 和 Turtle，构建静态页。

存储：pyoxigraph 的 `Store.load(path=…, format=RdfFormat.TURTLE, to_graph=NamedNode(…))` 把概念层、形状、映射、实例各装进一个 named graph（`to_graph` 参数已在 0.5.14 上确认）。

测试（pytest）：

- 每条转化规则原子守恒：RDKit 加氢后数各元素的原子数。
- 每个组成版本之和为 1；切割后各段收率之和为 1。
- CDU、HDS 进出质量相等；Python 里查一次，和 R3 互为备份。
- 好数据零违规；每份坏数据只触发它对应的规则。
- CQ1–CQ7 的结果等于 golden。
- 同一种子生成两次，输出逐字节相同。

版本：2026-12-13 在 PyPI 上查到的最新版是 linkml 1.12.1、pyshacl 0.40.2、pyoxigraph 0.5.14、rdkit 2026.9.3、chemicals 1.5.2，这一组已在同一个虚拟环境里装通；用 uv.lock 锁住。

数据与合规：

- 仓库里只放合成数据和自己写的代码，不带入任何前公司的代码、客户数据或真实化验单。
- 目前没有个人数据，PDPA 不涉及。以后接入真实化验单时，操作人姓名、工号属于个人数据，要处理 PDPA 的同意、用途限定、保留期和跨境传输；给海外客户做时另按 GDPR 看。
- 命名空间别长期用 example.org，换成你自己域名下的 IRI。

## 实施计划与验收

先做 M0 切面，再补到 v1。

**M0**

| 步骤 | 内容 | 估计用时 |
| --- | --- | --- |
| 1 | LinkML 骨架：Species、DefinedMolecule、MolecularLump、Composition、PropertyValue、CalculationRun 六个类；gen-owl、gen-shacl 跑通 | 1 小时 |
| 2 | 组分库：四个含硫显式分子，加 P、DBT 两列集总；RDKit 算分子式和硫，chemicals 查沸点 | 1 小时 |
| 3 | 合成原油 C-01，按沸点切割，算柴油收率和硫 | 1 小时 |
| 4 | R1、R2、R5 三条规则和 CQ1、CQ2、CQ6 三个查询，直接用“约束与查询”里的片段；每条规则配一份坏数据 | 1 小时 |

**v1**

| 模块 | 内容 |
| --- | --- |
| 模型 | 8 个系列全上；CutScheme、ReactionRule 版本化；SSSOM 映射表 |
| 计算 | 加氢、混合，以及“对照、校正、组成 v2”的完整流程 |
| 规则与查询 | 补上 R3、R4、R6、R7、R8 和 CQ3、CQ4、CQ5、CQ7 |
| 界面 | 方案 C 的四个视图和查询页，部署成静态站 |
| 文档 | README：建模决定、简化在哪、怎么复现 |

**验收**

| 验收项 | 标准 | 里程碑 |
| --- | --- | --- |
| 生成 | 一条命令从 LinkML 源生成 OWL、SHACL、JSON Schema、Pydantic，无报错 | M0 |
| 守恒 | 组成之和为 1（容差 1e-6）；每条转化规则原子守恒；CDU、HDS 质量平衡（0.1%） | M0 查组成，v1 查其余 |
| 校验 | 好数据零违规；每份坏数据只触发对应的规则 | M0 三条，v1 八条 |
| 能力问题 | 每个 CQ 有查询、有 golden 结果 | M0 三个，v1 七个 |
| 出处 | 任意计算值都能沿出处链走回样品 C-01，路径上每个运行都有输入和时间 | v1 |
| 可复现 | 同一种子生成两次，输出逐字节相同 | M0 |
| 标注 | 页面和 README 都写明合成数据、示意参数、不含动力学 | M0 |


## 风险、开放问题与参考资料

**风险与对策**

| 风险 | 后果 | 对策 |
| --- | --- | --- |
| 切割点、转化率、代表分子不符合实际 | 结论被误读 | 全部标“示意”；说清简化在哪；列为开放问题 |
| 分子表示与实际采用的体系不一致 | 方向跑偏 | 分子表示做成可替换的接口 |
| 版本号或标准状态说错 | 引用失实 | 文中版本都是 2026-12-13 查过的，代码里用锁文件；标准状态以查证来源为准 |

**开放问题**

1. 分子表示用哪一种：SOL、MTHS，还是自定义的结构单元体系？集总的粒度怎么定？
2. 快检预测值和实验室值对不上时，以哪个为准，校正怎么记录？
3. 原油评价里，实沸点数据和分子组成谁先谁后：先有组成再算 TBP，还是用 TBP 反推组成？
4. 方法标准换版本后，历史数据怎么处理：重算、只做标记，还是原样保留？
5. 常减压、加氢、催化这些场景包之间共用哪些上层概念，边界怎么划？

**参考资料**

分子表示

- Quann, R. J., & Jaffe, S. B. (1992). Structure-oriented lumping: describing the chemistry of complex hydrocarbon mixtures. Industrial & Engineering Chemistry Research, 31(11), 2483–2497.
- Jaffe, S. B., Freund, H., & Olmstead, W. N. (2005). 把 SOL 扩展到减压渣油. Industrial & Engineering Chemistry Research, 44(26), 9840–9852.
- Quann, R. J. (1998). Modeling the chemistry of complex petroleum mixtures. Environmental Health Perspectives, 106(Suppl 6), 1441–1448. doi:10.1289/ehp.98106s61441
- Gomez-Prado, J., Zhang, N., & Theodoropoulos, C. (2008). Characterisation of heavy petroleum fractions using modified MTHS representation. Energy, 33(6), 974–987. doi:10.1016/j.energy.2007.11.006

本体与标准

- Morbach, J., Wiesner, A., & Marquardt, W. (2009). OntoCAPE—A (re)usable ontology for computer-aided process engineering. Computers & Chemical Engineering, 33(10), 1546–1556.
- Marquardt, W., Morbach, J., Wiesner, A., & Yang, A. (2010). OntoCAPE: A Re-Usable Ontology for Chemical Process Engineering. Springer. ISBN 978-3-642-04654-4.
- Del Nostro, P., Goldbeck, G., & Toti, D. (2022). CHAMEO: An ontology for the harmonisation of materials characterisation methodologies. Applied Ontology, 17(3), 401–421. doi:10.3233/AO-220271
- EMMO 1.0.1：https://w3id.org/emmo/1.0.1，仓库 github.com/emmo-repo/EMMO，CC BY 4.0。
- Matentzoglu, N., et al. (2022). A Simple Standard for Sharing Ontological Mappings (SSSOM). Database, 2022, baac035. doi:10.1093/database/baac035
- Janowicz, K., et al. SOSA: A Lightweight Ontology for Sensors, Observations, Samples, and Actuators. arXiv:1805.09979
- W3C 推荐标准：PROV-O（2013-04-30）、SSN/SOSA（2017-10-19）、SKOS Reference（2009-08-18）、SHACL（2017-07-20）、DCAT 3（2024-08-22，https://www.w3.org/TR/vocab-dcat-3/）

方法标准

- ASTM D2892-24, Standard Test Method for Distillation of Crude Petroleum (15-Theoretical Plate Column)
- GB/T 17280-2017《原油蒸馏标准试验方法 15-理论塔板蒸馏柱》，状态见 ndls.org.cn 与 chinesestandard.net
- GB/T 6536、GB/T 17040 各版及采用关系：见 LinkML 练习的 data/valid.yaml，来源是全国标准信息公共服务平台

工具

- LinkML 1.12.1；pySHACL 0.40.2；pyoxigraph 0.5.14，npm 包 oxigraph 0.5.14；RDKit 2026.9.3；chemicals 1.5.2（Caleb Bell、Yoel Rene Cortes-Pena 等）
