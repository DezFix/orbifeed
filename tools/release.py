"""Описание версии для приложения и страницы GitHub: python tools/release.py app.apk номер папка"""
import hashlib
import json
import pathlib
import re
import sys


def notes(changelog):
    """Пункты верхнего раздела."""
    section = re.split(r"^## .*$", changelog, flags=re.M)[1]
    return [line[2:].strip() for line in section.splitlines() if line.startswith("- ")]


if __name__ == "__main__":
    apk, code, out = pathlib.Path(sys.argv[1]), int(sys.argv[2]), pathlib.Path(sys.argv[3])
    news = notes((pathlib.Path(__file__).parents[1] / "CHANGELOG.md").read_text(encoding="utf-8"))
    info = {"code": code, "name": f"0.1.{code}", "file": f"orbifeed-{code}.apk", "size": apk.stat().st_size,
            "sha256": hashlib.sha256(apk.read_bytes()).hexdigest(), "notes": news}
    out.mkdir()
    apk.rename(out / info["file"])
    (out / "version.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf-8")
    pathlib.Path("notes.md").write_text("\n".join(f"- {n}" for n in news) + "\n\nНужен Android 7 или новее.\n", encoding="utf-8")
