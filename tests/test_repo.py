"""Repository-level guards: one namespace everywhere, and byte-identical output across processes."""

import os
import subprocess
import sys

import yaml

from refinery_demo.config import ROOT, load_config


def test_namespace_is_the_same_everywhere():
    ns = load_config().namespace
    schema = yaml.safe_load((ROOT / "schema" / "refinery_demo.yaml").read_text(encoding="utf-8"))
    assert schema["prefixes"]["rfd"] == ns
    for f in [*(ROOT / "queries").glob("*.rq"), ROOT / "shapes" / "rules.ttl", *(ROOT / "vocab").glob("*.ttl")]:
        assert f"<{ns}>" in f.read_text(encoding="utf-8"), f


SNIPPET = """
import hashlib, json
from refinery_demo.config import load_config
from refinery_demo.pipeline import build_scenario
from refinery_demo.export import scenario_json
from refinery_demo.rdf import all_graphs, to_trig
sc = build_scenario(load_config(), code_version="test")
blob = to_trig(all_graphs(sc), sc.meta.namespace) + json.dumps(scenario_json(sc), ensure_ascii=False)
print(hashlib.sha256(blob.encode()).hexdigest())
"""


def test_two_processes_give_identical_bytes():
    digests = set()
    for seed in ("1", "2"):
        env = {**os.environ, "PYTHONHASHSEED": seed}
        out = subprocess.run([sys.executable, "-c", SNIPPET], env=env, capture_output=True, text=True, check=True)
        digests.add(out.stdout.strip())
    assert len(digests) == 1
