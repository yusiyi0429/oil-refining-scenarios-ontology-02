# 数据结构与导出契约

这是管线（`src/refinery_demo/`）和前端（`web/`）之间唯一的约定。改这里的字段，两边一起改。设计依据是 `docs/design-plan.md`（方案原文）。

## 1. 命名空间与 IRI

- `rfd: https://example.org/refinery-demo/`（之后换成自己的域名，只改 `config/crude_C01.yaml` 里的 `namespace` 一处）
- 实例 IRI = `rfd:` + 本文里的 `id`，例如 `rfd:diesel`、`rfd:comp-diesel-v1`、`rfd:run-cut-v1`。
- 前端和 JSON 里一律用短 id（不带前缀），前端需要 IRI 时自己拼。

## 2. 核心对象（Python 里的类型，也是 JSON 里的形状）

| 对象 | 字段 | 说明 |
| --- | --- | --- |
| Species | `id`, `kind` (`molecule`/`lump`), `label`, `formula`, `molar_mass` (g/mol), `sulfur_mass_fraction` (0–1), `smiles`, `inchikey`?, `series`?, `carbon_number`?, `representative_smiles`?, `approximate` (bool), `boiling_point` → PropertyValue id | molecule 是显式分子；lump 是 series × carbon_number 一格，物性取自代表分子，`approximate=true` |
| Stream | `id`, `label`, `fraction_type` (`crude`/`naphtha`/`diesel`/`atm_residue`/`treated_diesel`/`hydrogen`/`h2s`), `basis_mass_kg`, `generated_by` → run id? | 基准：100 kg 原油 |
| Composition | `id`, `stream`, `version` (int), `is_current`, `was_revision_of`?, `generated_by`?, `entries: [{species, mass_fraction}]` | 按版本存，不覆盖 |
| PropertyValue | `id`, `subject` (stream 或 species id), `property` (`sulfur_content`/`yield`/`normal_boiling_point`), `value`, `unit` (`PERCENT`/`DEG_C`), `origin` (`measured`/`calculated`/`reference`/`estimated`), `procedure`?, `run`?, `lab`?, `date`? | measured → `procedure` 必填（方法版本 id）；calculated → `run` 必填；reference/estimated → `procedure` 记数据源名（如 `chemicals:CRC_INORG_ORG`、`JOBACK`、`series_interpolation`） |
| CalculationRun | `id`, `kind` (`cut`/`hds`/`blend`), `used: [id]`, `generated: [id]`, `started_at` (ISO，取自配置，保证可复现), `agent`, `code_version` | prov:Activity |
| ProcessUnit | `id` (`cdu`/`hds`), `unit_type` (`CDU`/`HDS`), `inlets: [stream id]`, `outlets: [stream id]` | |
| CutScheme | `id`, `version`, `illustrative: true`, `cuts: [{fraction_type, cut_start, cut_end}]`（°C，左闭右开，首段 start 和末段 end 可为 null） | |
| ReactionRule | `id`, `version`, `applies_to` (species id 或 series), `products: [{species, nu}]`, `h2_nu`, `conversion`, `illustrative: true` | |
| MethodEdition | `id`, `label`, `status` (`current`/`superseded`/`withdrawn`), `supersedes`?, `source` | 例：`gbt-17040-2019` supersedes `gbt-17040-2008` |

## 3. RDF 映射（instances 图）

- PropertyValue → `a sosa:Observation`；`sosa:hasFeatureOfInterest`、`sosa:observedProperty rfd:<property>`、`sosa:hasSimpleResult`（xsd:decimal 或 xsd:double，统一 double）、`qudt:unit unit:<UNIT>`、`rfd:origin "measured"`、`sosa:usedProcedure rfd:<edition>`、`prov:wasInformedBy rfd:<run>`。
- Composition → `a rfd:Composition`；`rfd:entry [ rfd:species rfd:<sp> ; rfd:mass_fraction w ]`（entry 用确定性 IRI `rfd:<comp>-e<n>`，不用空节点）；`rfd:of_stream`、`rfd:version`、`rfd:is_current`、`prov:wasRevisionOf`、`prov:wasGeneratedBy`。
- Stream → `rfd:from_sample rfd:C-01`（原油）；其他物流 `prov:wasGeneratedBy rfd:<run>`、`rfd:basis_mass_kg`。
- CalculationRun → `a prov:Activity, rfd:CalculationRun`；`prov:used`、`prov:startedAtTime`、`prov:wasAssociatedWith`、`rfd:code_version`。
- ProcessUnit → `rfd:inlet` / `rfd:outlet`。MethodEdition → `rfd:supersedes`。
- named graph：`rfd:graph/schema`（gen-owl）、`rfd:graph/shapes`、`rfd:graph/vocab`（SKOS）、`rfd:graph/mappings`、`rfd:graph/instances`、`rfd:graph/dataset`（DCAT，标“合成”）。

## 4. 导出文件（`make web` 拷到 `web/public/data/`）

| 文件 | 内容 |
| --- | --- |
| `scenario.json` | `{ meta, species[], streams[], compositions[], properties[], runs[], units[], cut_schemes[], reaction_rules[], method_editions[], lineage[] }`；`meta = { synthetic: true, seed, code_version, generated_at, disclaimers: [string] }`；`lineage = [{ from, predicate, to }]`，覆盖 PROV 边和 `of_stream`/`from_sample`，前端出处链只从这里取边 |
| `validation.json` | `{ rules: [{ id, title, severity }], datasets: [{ id, label, results: [{ rule, severity, focus, message }] }], matrix: { [dataset]: [rule id] } }`；`id` 为 `good` 或 `bad-R1` … `bad-R8` |
| `store.trig` | 上面所有 named graph，前端用 oxigraph WASM `store.load(text, { format: "application/trig" })` 装入 |
| `queries.json` | `[{ id: "cq1", title, question, sparql }]`，sparql 来自 `queries/cqN.rq` 原文 |

## 5. 校验口径

- 好数据：Violation 为 0；Warning 恰好等于基线 `{R5 @ 那条 GB/T 17040-2008 的历史硫含量记录}`。
- 每份坏数据：结果减去好数据基线后，只剩它对应的那一条规则（焦点节点也只多出那一处）。
- R6 只比较“由当前组成版本算出”的计算值（v1 的历史偏差已被 v2 校正，不再报警）；CQ4 用同一段查询体、不加当前版本过滤，列出包括已校正在内的全部偏差。两者的 SPARQL 只在 `queries/` 写一份，构建时拼进 shapes。
