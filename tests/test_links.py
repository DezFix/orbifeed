"""Какая ссылка откроется в приложении: настоящий inApp из people.js с настоящими описаниями сетей."""
import json
import pathlib
import re
import shutil
import subprocess

import pytest

from core import server

PEOPLE = pathlib.Path(server.WEB) / "static/people.js"
LINKS = {
    "https://example.com/": None, "https://habr.com/ru/articles/1/": None, "не ссылка": None,
    "https://x.com/anna/status/12": "x:12", "https://x.com/anna": "x:@anna",
    "https://www.threads.com/@olga.demo/post/DhqWAJaP_k0": "t:4065158380782614836",
    "https://www.instagram.com/reel/DhqWAJaP_k0/?igsh=1": "i:4065158380782614836", "https://instagram.com/olga.demo/": "i:@olga.demo",
    "https://www.instagram.com/explore/": None,
}


@pytest.mark.skipif(not shutil.which("node"), reason="нужен node")
def test_links_open_where_they_belong():
    code = re.search(r"function inApp\(.*?\n}\nfunction codeToId\(.*?\n}\n", PEOPLE.read_text(encoding="utf-8"), re.S)[0]
    script = f"const NETS = {json.dumps(server.public_nets())}, NET_IDS = Object.keys(NETS);\n{code}\nconsole.log(JSON.stringify({json.dumps(list(LINKS))}.map((u) => {{ const r = inApp(u); return r && (r.post || r.person); }})));"
    out = subprocess.run(["node", "-"], input=script, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    assert dict(zip(LINKS, json.loads(out))) == LINKS
