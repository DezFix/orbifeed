import importlib.util
import pathlib

ROOT = pathlib.Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("release", ROOT / "tools/release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def test_only_the_top_section():
    assert release.notes("# Имя\n\n- вступление\n\n## 2\n\n- один\n- два\n\n## 1\n\n- старое\n") == ["один", "два"]


def test_changelog_has_news():
    assert release.notes((ROOT / "CHANGELOG.md").read_text(encoding="utf-8"))
