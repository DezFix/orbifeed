"""Ответы под комментариями загружаются заранее: настоящий talk.js с ненастоящим экраном."""
import json
import pathlib
import shutil
import subprocess

import pytest

from core import server

TALK = pathlib.Path(server.WEB) / "static/talk.js"
STAGE = """
const sent = [], toasts = [], visiting = new Set(), state = { thread: null };
let saver = false, tops = {}, store = [];
const Native = { saver: () => saver }, Nets = { replies: (post, id, quiet) => sent.push([id, quiet]) };
const current = () => ({ name: "post", arg: "i:1" }), toast = (t) => toasts.push(t), innerHeight = 1000, render = () => {};
const document = { querySelectorAll: () => Object.entries(tops).map(([id, top]) => ({ dataset: { id }, getBoundingClientRect: () => ({ top, bottom: top + 40 }) })) };
const loadThread = async () => { state.thread = { id: "i:1", comments: [...store] }; readAhead(); };
const setTimeout = (f, ms) => { if (ms < 1000) queueMicrotask(f); }, clearTimeout = () => {};
const c = (id, replies = 0, up = "") => ({ id, replies, up, flat: true });
const calm = async () => { for (let i = 0; i < 50; i++) await null; };
const check = (got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(got) + " вместо " + JSON.stringify(want)); };
"""
PLAY = """
(async () => {
  store = [c("a", 2), c("b"), c("d", 1), c("far", 1)]; tops = { a: 100, d: 300, far: 9000 };
  saver = true; await loadThread(); check(sent, []); saver = false;
  await loadThread(); check(sent, [["a", true]]);                       // по одному, начиная с верхнего
  store.push(c("a1", 0, "a"), c("a2", 0, "a"));
  await loadThread(); await calm(); check(sent, [["a", true], ["d", true]]); // ответы видны: сообщения от страницы не ждём
  talkActions.replies({ id: "d" });                                     // человек не дождался и нажал
  repliesDone({ comment: "d", ok: false }); await calm();
  check(sent.slice(2), [["d", false]]); check(toasts, []);              // теперь уже просим всерьёз
  talkActions.replies({ id: "far" }); check(sent.length, 3);            // ждёт своей очереди
  repliesDone({ comment: "d", ok: false }); await calm();
  check(toasts.length, 1); check(sent.slice(3), [["far", false]]);
  repliesDone({ comment: "far", ok: true }); await calm();
  check(talk.spent.has("far"), true); check(sent.length, 4);            // и больше ничего не спрашиваем
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
"""


@pytest.mark.skipif(not shutil.which("node"), reason="нужен node")
def test_replies_come_before_they_are_asked_for():
    done = subprocess.run(["node", "-"], input="{" + STAGE + TALK.read_text(encoding="utf-8") + PLAY + "}", capture_output=True, text=True, encoding="utf-8")
    assert done.stdout.strip() == "ok", done.stderr
