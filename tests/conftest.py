import json
import urllib.request
from pathlib import Path

import pytest

from macro_tracker import log

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def load():
    return lambda name: json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    """No test may reach the network or the real food log."""

    def no_network(*args, **kwargs):
        raise AssertionError("test tried to use the network")

    monkeypatch.setattr(urllib.request, "urlopen", no_network)
    monkeypatch.setattr(log, "DEFAULT_DB", tmp_path / "test.db")
