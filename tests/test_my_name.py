"""Имя вошедшего человека на странице X. Функция работает на странице, поэтому проверяем её в node."""
import json
import shutil
import subprocess

import pytest
from core.nets import x


@pytest.mark.skipif(not shutil.which("node"), reason="нет node")
@pytest.mark.parametrize("faces, link, name", [
    (["unknown"], None, ""), (["unknown", "marina_demo"], None, "marina_demo"), (["marina_demo"], None, "marina_demo"), (["unknown"], "/marina_demo", "marina_demo"), ([], None, "")])
def test_placeholder_is_not_a_name(faces, link, name):
    page = """const el = (k, v) => ({ getAttribute: (a) => (a === k ? v : null), textContent: "" });
    const window = {}, faces = %s, link = %s;
    const document = { querySelector: () => link && el("href", link), querySelectorAll: (s) => (s.includes("UserAvatar") ? faces.map((f) => el("data-testid", "UserAvatar-Container-" + f)) : []) };
    console.log((%s)());""" % (json.dumps(faces), json.dumps(link), x.CONFIG["me_js"])
    assert subprocess.run(["node", "-e", page], capture_output=True, text=True, check=True).stdout.strip() == name
