# 数据结构与导出契约

这是管线（`src/refinery_demo/`）和前端（`web/`）之间唯一的约定。改这里的字段，两边一起改。设计依据是 `docs/design-plan.md`（方案原文）。

## 1. 命名空间与 IRI

- `rfd: https://example.org/refinery-demo/`（之后换成自己的域名。命名空间写在 `config/crude_C01.yaml` 的 `namespace`、`schema/refinery_demo.yaml` 的 `rfd` 前缀、`queries/*.rq`、`shapes/rules.ttl`、`vocab/*.ttl` 里，要一起改；`tests/test_repo.py` 检查它们一致）
- 实例 IRI = `rfd:` + 本文里的 `id`，例如 `rfd:diesel`、`rfd:comp-diesel-v1`、`rfd:run-cut-v1`。
- 前端和 JSON 里一律用短 id（不带前缀），前端需要 IRI 时自己拼。
- id 规则：组成 `comp-<stream>-v<n>`；运行 `run-cut-v<n>`、`run-hds-v<n>`、`run-correct-v2`；计算值 `obs-<stream>-<S|yield>-calc-v<n>`；实测值 `obs-<stream>-<S|yield>-meas`（历史记录 `obs-crude-S-meas-hist`）；沸点 `obs-<species>-tb`；CQ3 的脱除硫 `obs-<species>-Sremoved-v<n>`；样品 `C-01`。

## 2. 核心对象（Python 里的类型，也是 JSON 里的形状）

| 对象 | 字段 | 说明 |
| --- | --- | --- |
| Species | `id`, `kind` (`molecule`/`lump`), `label`, `formula`, `molar_mass` (g/mol), `sulfur_mass_fraction` (0–1), `smiles`, `inchikey`?, `cas`?, `series`?, `carbon_number`?, `representative_smiles`?, `approximate` (bool), `boiling_point` → PropertyValue id | molecule 是显式分子；lump 是 series × carbon_number 一格，物性取自代表分子，`approximate=true`，`smiles` 等于 `representative_smiles`。含硫显式分子也带 series / carbon_number（噻吩 T@4、苯并噻吩 BT@8、DBT DBT@12、4,6-DMDBT DBT@14）。加氢产物的系列是 `T_HDS`/`BT_HDS`/`DBT_HDS` |
| Stream | `id`, `label`, `fraction_type` (`crude`/`naphtha`/`diesel`/`atm_residue`/`treated_diesel`/`hydrogen`/`h2s`), `basis_mass_kg`, `generated_by` → run id?, `from_sample`?（只有原油） | 基准：100 kg 原油。质量和 generated_by 取当前组成版本那次运行 |
| Composition | `id`, `stream`, `version` (int), `is_current`, `basis_mass_kg`, `was_revision_of`?, `generated_by`?, `entries: [{species, mass_fraction}]` | 按版本存，不覆盖。`basis_mass_kg` 是这一版物流的质量（100 kg 原油基准）；当前版本的值等于 Stream 的 `basis_mass_kg`，旧版本的物流质量只在这里 |
| PropertyValue | `id`, `subject` (stream 或 species id), `property` (`sulfur_content`/`yield`/`normal_boiling_point`/`sulfur_removed`), `value`, `unit` (`PERCENT`/`DEG_C`), `origin` (`measured`/`calculated`/`reference`/`estimated`), `procedure`?, `run`?, `lab`?, `date`? | measured → `procedure` 必填（方法版本 id）；calculated → `run` 必填；reference/estimated → `procedure` 记数据源 id，必须等于某个 `data_sources[].id`（如 `chemicals-CRC_INORG_ORG`、`JOBACK`、`series_interpolation`、`hds_feed_carryover`；RDF 里是 `rfd:<id>`，所以 id 只用 IRI 安全的字符，不含冒号）。`sulfur_removed`：subject 是组分，值是该组分加氢脱掉的硫占进料总硫的百分比，`run` 指向那次加氢（CQ3） |
| CalculationRun | `id`, `kind` (`cut`/`hds`/`blend`/`correction`), `used: [id]`, `generated: [id]`, `started_at` (ISO，取自配置，保证可复现), `agent`, `code_version` | prov:Activity。`correction`：`run-correct-v2` 用原油组成 v1、切割方案、柴油硫实测值和 v1 计算值，生成原油组成 v2。blend 未实现 |
| ProcessUnit | `id` (`cdu`/`hds`), `unit_type` (`CDU`/`HDS`), `inlets: [stream id]`, `outlets: [stream id]` | |
| CutScheme | `id`, `version`, `illustrative: true`, `cuts: [{fraction_type, cut_start, cut_end}]`（°C，左闭右开，首段 start 和末段 end 可为 null） | |
| ReactionRule | `id`, `version`, `applies_to` (species id 或 series), `reactant` (species id), `products: [{species, nu}]`, `h2_nu`, `conversion`, `illustrative: true` | 反应式 = reactant + h2_nu H2 → products。组分 id 优先于系列；集总格套所属系列的规则，产物是同碳数的“脱硫产物”集总 |
| MethodEdition | `id`, `label`, `status` (`current`/`superseded`/`withdrawn`), `supersedes`?, `source` | 例：`gbt-17040-2019` supersedes `gbt-17040-2008` |
| CrudeSample | `id`, `label`, `received_on`, `lab`, `analyst` | 实验室和分析员只用角色名 |
| ObservableProperty | `id`, `label`, `unit`, `comparison_tolerance`? | R6 的阈值挂在这里：**绝对值**，单位同性质本身（硫含量和收率都是质量百分点，wt%）。R6 / CQ4 判据是 `ABS(计算值 − 实测值) > comparison_tolerance` |
| DataSource | `id`, `label` | 查表或估算沸点的数据源 |

可选字段（带 ? 的）没有值时**不出现**，不写 null；只有 `cut_start` / `cut_end` 在开放端显式写 null。

## 3. RDF 映射（instances 图）

- PropertyValue → `a sosa:Observation`；`sosa:hasFeatureOfInterest`、`sosa:observedProperty rfd:<property>`、`sosa:hasSimpleResult`（xsd:decimal 或 xsd:double，统一 double）、`qudt:unit unit:<UNIT>`、`rfd:origin "measured"`、`sosa:usedProcedure rfd:<edition>`、`prov:wasInformedBy rfd:<run>`。
- Composition → `a rfd:Composition`；`rfd:entry [ rfd:species rfd:<sp> ; rfd:mass_fraction w ]`（entry 用确定性 IRI `rfd:<comp>-e<n>`，不用空节点）；`rfd:of_stream`、`rfd:version`、`rfd:is_current`、`rfd:basis_mass_kg`、`prov:wasRevisionOf`、`prov:wasGeneratedBy`。
- Stream → `rfd:from_sample rfd:C-01`（原油）；其他物流 `prov:wasGeneratedBy rfd:<run>`、`rfd:basis_mass_kg`；`rfd:fraction_type rfd:fraction-<code>`（SKOS 概念，在 vocab 图）。
- Species → `a rfd:DefinedMolecule` 或 `rfd:MolecularLump`；`rfd:series rfd:series-<code>`、`rfd:representation rfd:representation-<explicit|MTHS>`（SKOS 概念）；显式分子写 `rfd:smiles`，集总写 `rfd:representative_smiles`。
- CalculationRun → `a prov:Activity, rfd:CalculationRun`；`rfd:kind`、`prov:used`、`prov:generated`、`prov:startedAtTime`、`prov:wasAssociatedWith rfd:<agent>`（`a prov:SoftwareAgent`）、`rfd:code_version`。
- ProcessUnit → `rfd:inlet` / `rfd:outlet`。MethodEdition → `rfd:supersedes`。
- 实例图里的谓词只用 schema 里有的槽：gen-shacl 生成的封闭形状会拦住 schema 之外的谓词。
- `queries/*.rq` 都带 `FROM <https://example.org/refinery-demo/graph/instances>`，所以前端直接 `store.query(sparql)` 就只查实例图。
- named graph：`rfd:graph/schema`（gen-owl）、`rfd:graph/shapes`、`rfd:graph/vocab`（SKOS）、`rfd:graph/mappings`、`rfd:graph/instances`、`rfd:graph/dataset`（DCAT，标“合成”）。

## 4. 导出文件（`make web-data` 拷到 `web/public/data/`；那个目录不进 git，由 `make web-data` 重新生成）

| 文件 | 内容 |
| --- | --- |
| `scenario.json` | `{ meta, species[], streams[], compositions[], properties[], runs[], units[], cut_schemes[], reaction_rules[], method_editions[], lineage[] }`；另有 `samples[]`、`observable_properties[]`、`data_sources[]`；`meta = { synthetic: true, seed, code_version, generated_at, namespace, disclaimers: [string] }`；`lineage = [{ from, predicate, to }]`，覆盖 PROV 边和 `of_stream`/`from_sample`，前端出处链只从这里取边。**方向：`from` 是派生出来的东西，`to` 是它的来源。** `predicate` 取值：`wasInformedBy`（计算值 → 运行）、`usedProcedure`（实测值 → 方法版本；查表/估算值 → 数据源）、`hasFeatureOfInterest`（只给实测值：实测值 → 它测的物流，再经 `from_sample` 或 `wasGeneratedBy` 走到样品 C-01）、`used`（运行 → 输入）、`wasGeneratedBy`（组成或物流 → 运行）、`wasRevisionOf`（组成 v2 → v1）、`of_stream`（组成 → 物流）、`from_sample`（原油 → C-01）。边里可能有环：校正运行用了柴油硫实测值，而柴油当前版本又由校正后的组成算出，遍历时要记已访问节点 |
| `validation.json` | `{ rules: [{ id, title, severity, constraints, reuses? }], datasets: [{ id, label, results: [{ rule, severity, focus, message }], diff: { removed: [[s, p, o]], added: [[s, p, o]] } }], matrix: { [dataset]: [rule id] } }`；`id` 为 `good` 或 `bad-R1` … `bad-R8`。`severity` 是不带前缀的 `Violation` / `Warning`。`rules` 里多一条 `schema`，代表 gen-shacl 生成的形状。`constraints` 是这条规则的形状用到的 SHACL 约束参数（CURIE，如 `sh:hasValue`、`sh:sparql`），从 `shapes/rules.ttl`、`shapes/generated.ttl` 读出，外层在前、同层按 SHACL 规范的顺序；`reuses` 是它拼进来的那条 CQ 的 id（R3 → `cq5`，R6 → `cq4`），没有就不出现。`matrix.good` = 好数据触发的规则（基线，`["R5"]`）；`matrix["bad-Rn"]` = 减去基线后剩下的规则（应为 `["Rn"]`）。`focus` 是短 id。`diff` 是这份数据和好数据实例图的三元组差（直接对两份 Turtle 做集合差，不按规则写代码）：`removed` 是好数据有、这份没有的，`added` 反之；好数据两边都是空表。`s` 是短 id；`p` 是 CURIE（`qudt:unit`、`sosa:hasSimpleResult`、`rfd:outlet`、`rdf:type`…，`rfd:` 的谓词也写成 CURIE）；`o` 是 `rfd:` 下的短 id、其他命名空间的 CURIE（`unit:DEG_C`）或 JSON 字面量（数、布尔、字符串）。`o` 该怎么读由 `p` 决定。新加的节点（如坏数据 R2 的 `comp-diesel-v2-ebad`）用 `rdf:type` 三元组声明类，再挂到父对象上。前端把 `diff` 应用到 `scenario.json` 上，得到这份数据的场景 |
| `store.trig` | 上面所有 named graph，前端用 oxigraph WASM `store.load(text, { format: "application/trig" })` 装入 |
| `queries.json` | `[{ id: "cq1", title, question, sparql }]`，sparql 来自 `queries/cqN.rq` 原文（`#@this` / `#@shape` 注释行是给 R3、R6 拼形状用的，对查询没有影响） |
| `mappings.json` | `{ curie_map: { prefix: IRI 前缀 }, mappings: [{ subject_id, subject_label, predicate_id, object_id, object_label, mapping_justification, object_source?, object_source_version?, mapping_date?, comment? }] }`，逐行照抄 `mappings/refinery-demo.sssom.tsv`，空格子不出现。`object_id` 以 `TODO-verify:` 开头表示没有核验通过，不是 CURIE；其余 CURIE 用 `curie_map` 展开成 IRI |

## 5. 校验口径

- 好数据：Violation 为 0；Warning 恰好等于基线 `{R5 @ 那条 GB/T 17040-2008 的历史硫含量记录}`。
- 每份坏数据：结果减去好数据基线后，只剩它对应的那一条规则（焦点节点也只多出那一处）。
- R6 只比较“由当前组成版本算出”的计算值（v1 的历史偏差已被 v2 校正，不再报警）；CQ4 用同一段查询体、不加当前版本过滤，列出包括已校正在内的全部偏差。两者的 SPARQL 只在 `queries/` 写一份，构建时拼进 shapes。
