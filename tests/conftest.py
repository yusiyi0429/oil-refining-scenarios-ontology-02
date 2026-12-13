import pytest

from refinery_demo.config import load_config
from refinery_demo.pipeline import build_scenario


@pytest.fixture(scope="session")
def cfg():
    return load_config()


@pytest.fixture(scope="session")
def scenario(cfg):
    # A fixed code_version keeps test outputs independent of the git HEAD.
    return build_scenario(cfg, code_version="test")
