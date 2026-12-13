# 一条链：LinkML 源 -> 生成物 -> 合成数据 -> 校验 -> 查询 -> 前端数据。全部合成数据。
RUN    := uv run
SCHEMA := schema/refinery_demo.yaml
GEN    := schema/generated

.PHONY: all gen data validate query golden impact web-data test

all: gen data validate query web-data

gen:
	mkdir -p $(GEN)
	$(RUN) linkml-lint --ignore-warnings $(SCHEMA)
	$(RUN) gen-owl --format ttl --no-metadata --no-use-native-uris --xsd-anyuri-as-iri --skip-vacuous-min-zero-cardinality-axioms --skip-vacuous-local-range-axioms --consolidate-cardinality-axioms $(SCHEMA) > $(GEN)/refinery_demo.owl.ttl
	$(RUN) gen-shacl $(SCHEMA) > shapes/generated.ttl
	$(RUN) gen-json-schema $(SCHEMA) > $(GEN)/refinery_demo.schema.json
	$(RUN) gen-pydantic $(SCHEMA) > $(GEN)/refinery_demo_pydantic.py

data:
	$(RUN) python -m refinery_demo data

validate:
	$(RUN) python -m refinery_demo validate

query:
	$(RUN) python -m refinery_demo query

# 接受当前结果为新的 golden（先看 make impact 的差异）
golden:
	$(RUN) python -m refinery_demo golden

# 改 schema、配置或代码后：重跑整条链，把校验矩阵和 CQ 结果跟 golden 比
impact: gen data validate query
	$(RUN) python -m refinery_demo impact

web-data:
	$(RUN) python -m refinery_demo web-data

test:
	$(RUN) pytest -q
