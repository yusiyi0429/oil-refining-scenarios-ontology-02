# 炼油场景本体 demo：分子层面 · 工艺流程 · 出处

**全部是合成数据。** 原油和调和组分的组成、实测值、切割点、转化率、配入量、对照阈值都是示意参数，不代表任何真实原油、油品、装置或化验单。

一条 `make` 链从 LinkML 源走到前端要读的数据：合成原油 C-01 → 分子组成 → 常压切割 → 示意加氢脱硫 → 和外购低硫组分按质量调和 → 调和柴油。设计见 `docs/design-plan.md`，管线和前端之间的数据约定见 `docs/contract.md`。

## 它证明三件事

1. **分子组成在本体里。** 原油和每股物流都是“显式分子或同系物 × 碳数集总 × 质量分数”，按版本存（`rfd:Composition`）。馏分收率和硫含量由组成算出，再和合成实测值对照。
2. **每个计算值都能追到出处。** 每次计算是一个 `prov:Activity`，记下用了哪版组成、哪版切割方案或转化规则、开始时间和代码版本。CQ7 从精制柴油的计算硫一路走回样品 C-01、实验室和方法版本。
3. **规则拦得住错数据。** 8 条手写 SHACL 规则（R1–R8）加上 gen-shacl 生成的形状。好数据零违规，只有一条预期的 R5 警告；`data/bad/` 里每份坏数据只坏一处，只多出它对应的那条规则。

## 怎么复现

需要 [uv](https://docs.astral.sh/uv/)，Python 3.13。

```sh
uv sync
make all      # gen -> data -> validate -> query -> web-data
uv run pytest
make impact   # 改了 schema、配置或代码后：重跑整条链，和 data/golden 比
```

| 目标 | 做什么 | 产物 |
| --- | --- | --- |
| `make gen` | LinkML 源生成 OWL、SHACL、JSON Schema、Pydantic | `schema/generated/`、`shapes/generated.ttl` |
| `make data` | 组分库 → 原油 v1 → 切割 → 加氢 → 调和 → 合成实测 → 校正出 v2 → 重算 | `data/good/`、`data/bad/`、`data/out/store.trig`、`data/out/scenario.json`、`data/out/mappings.json` |
| `make validate` | pySHACL 跑好数据和 8 份坏数据，打印规则 × 数据矩阵 | `data/out/validation.json` |
| `make query` | pyoxigraph 跑 CQ1–CQ7 | `data/out/cq/*.json`、`data/out/queries.json` |
| `make golden` | 把当前结果接受为 golden | `data/golden/` |
| `make web-data` | 把前端要的五个文件拷到 `web/public/data/` | |

同一种子跑两次，输出逐字节相同（排序、固定时间戳、浮点统一保留 10 位有效数字）。`code_version` 取 `git rev-parse --short HEAD`，所以换了提交，导出文件里的这一个字段会变；也因为这个，`data/good/`、`data/bad/`、`data/out/` 和 `web/public/data/` 不进 git，跑 `make all` 现生成。进 git 的生成物只有不含版本号的：`schema/generated/`、`shapes/generated.ttl`、`data/golden/`、`data/cache/`。

## 简化在哪

- **合成数据**：碳数分布、系列份额、目标总硫都在 `config/crude_C01.yaml`；实测值由组成 v1 加固定种子的噪声生成，柴油硫故意偏 15%，用来演示“对照、校正、出组成 v2”。
- **示意参数**：切割点 180 / 350 °C、四条加氢转化率、R6 阈值都是示意值。真实场景的阈值应换成方法标准给的再现性。
- **理想切割**：组分按正常沸点整份分到一段，不考虑相邻馏分的重叠。
- **调和组分是合成的**：外购低硫柴油调和组分的组成和配入量（每 100 kg 原油另加 20 kg，不属于原油那 100 kg）写在 `config/crude_C01.yaml`。调和只按质量混合，硫按质量加和；不设产品规格。取法见 `docs/contract.md` §2.1。
- **不含动力学**：加氢只用“转化率 × 化学计量”的直接脱硫路径；集总格套所属系列的规则，产物记成该系列的“脱硫产物”集总，沸点沿用原料那一格。
- **集总物性取自代表分子**，标“近似”。沸点优先取 `chemicals` 库的非 JOBACK 数据源，只有 JOBACK 时标“估算”，查不到时同系列按碳数线性插值，也标“估算”（插的是“比同碳数正构烷烃高多少”，这样苯并噻吩系列只有一个已知点也能插，两端取最近的已知差值）。查表结果缓存在 `data/cache/boiling_points.json`。
- **ChEBI 只记编号**：显式分子的 ChEBI 编号取 ChEBI 公共检索里 InChIKey 完全相同的那一条（2026-12-14 查询，OLS 上是 ChEBI release 258，名称一致、未废弃），缓存在 `data/cache/chebi.json`，RDF 里写成 `oboInOwl:hasDbXref`。10 个显式分子里 8 个有编号；4,6-DMDBT 和 3,3'-二甲基联苯在 ChEBI 里按 InChIKey 和名称都查不到，留空。`python -m refinery_demo data --refresh-cache` 会重查这两份缓存。
- **校正只做一步**：把沸点落在柴油段的含硫组分按比例缩放、再归一化，让柴油计算硫等于实测值。不做分子重构求解。缩放会让原油总硫也跟着变，demo 没有对原油总硫再做约束。

## 已知缺口

- 方法版本字典（`config/method_editions.yaml`）的 13 条都在一手来源核对过：国标查全国标准信息公共服务平台，ASTM 查 store.astm.org，2026-12-14。每条的 `source` 写了核对的页面和看到的状态、日期、代替关系。和设计方案的出入有两处：ASTM D2892-24 已是 Historical，现行为 D2892-25；GB/T 17280-1998 被 2009 版全部代替，状态从“废止”改成“被代替”。方案说要复用的“LinkML 练习里核过的 7 条记录”不在本机，没法逐条对照；GB/T 6536、ASTM D86、GB/T 17040、ASTM D4294 四个系列是重新核对后补的，各收现行版和它直接代替的那一版，不保证和练习里的 7 条相同。GB/T 17280-2009 修改采用 ASTM D2892:2005；2017 版的平台页面没写采标情况，所以字典里不记 GB/T 和 ASTM 之间的采用关系。
- `mappings/refinery-demo.sssom.tsv` 的 8 行映射里 7 行在原始文件里核对过 IRI 和标签（EMMO 1.0.1、CHAMEO 1.0.1、OntoCAPE 2.0 官方发布包、ChEBI），核对位置记在每行的 comment 里。物流 → OntoCAPE MaterialStream 没有核验通过：官方发布包只引用这个类，连它所在的 behavior.owl 也不声明它；包里声明的只有按相态或装置限定的子类（LiquidMaterialStream、MixedMaterialStream 等），比物流窄；EMMO 1.0.1 和 CHAMEO 1.0.1 里也没有物流类。所以仍是 `TODO-verify:` 占位，复查的文件和行号写在那一行的 comment 里。OntoCAPE 的 IRI 照抄官方文件的 `file:/C:/OntoCAPE/` 基 IRI。
- JOBACK 估算值有几格明显偏高（如 `lump-A2-C26` 572 °C）。这些格都标了“估算”，而且都在 350 °C 以上，只影响常压渣油内部，不影响切割结果。
- `gen-owl` 用 `--no-use-native-uris`，让 OWL 里的类 IRI 和数据、SHACL 一致（`sosa:Observation`、`sosa:ObservableProperty`、`prov:SoftwareAgent`）。代价是生成的 OWL 会对这几个外部类写 `rdfs:subClassOf rfd:Thing`，只在本 demo 的图里成立。校验时这份 OWL 作为 `ont_graph` 混进数据图，`sh:class` 才认得子类。
- `make gen` 里的 linkml-lint 还剩 4 条警告（Makefile 用 `--ignore-warnings`，不拦）。3 条是 `UnitTypeEnum` 的 `CDU`、`HDS`、`BLENDER` 不是 snake_case：改名会改导出数据和前端读到的值，所以保留。1 条是 `rfd` 前缀在 prefixmaps 公共表里指向别的命名空间：`rfd` 是本 demo 自己的前缀，属误报。原来缺描述的 71 条都补了；补描述不改生成物的语义：去掉描述注解后，OWL 和 SHACL 图同构，JSON Schema 和 Pydantic 字段不变。
- 命名空间写在 `config/crude_C01.yaml`、`schema/refinery_demo.yaml` 的 `rfd` 前缀、`queries/*.rq`、`shapes/rules.ttl` 和 `vocab/*.ttl` 里；`tests/test_repo.py` 检查它们一致。换命名空间要一起改。
