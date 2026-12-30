"""Страница поста Threads с декабря 2026: пост и комментарии приходят отдельно, а в thread_items лежат только рекомендации."""
import json

import pytest

from core import server
from core.nets import threads
from core.store import Store
from samples import reply_views, t_body, thread

ANSWER = {"is_reply": True, "reply_to_author": {"username": "olga.demo"}}


def answer(key, text, **info):
    return thread(key, text, user=f"guest{key}", info={**ANSWER, **info}, taken_at=1798624900)


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", Store(str(tmp_path / "feed.db")))
    return server.store


def test_replies_are_shown_without_recommendations(store):
    main = json.dumps({"data": {"media": thread("1", "Сам пост")["thread_items"][0]["post"]}})
    page = {"data": {**reply_views([answer("2", "Первый"), answer("3", "Ответ на первый")], [answer("4", "Второй")]),
                     "relatedPosts": {"threads": [thread("9", "Похожее", user="other")]}}}
    for body in (json.dumps(page), main):
        assert any(m in body for m in threads.CONFIG["marker"])
        assert server.ingest("t", "embedded", "", "", "t:1", body) > 0
    assert store.post("t:1")["text"] == "Сам пост"
    assert [p["text"] for p in store.comments("t:1")] == ["Первый", "Ответ на первый", "Второй"]


def test_next_page_of_replies(store):
    server.ingest("t", "", "", "", "t:1", json.dumps({"data": reply_views([answer("2", "Первый")])}))
    server.ingest("t", "", "", "", "t:1", json.dumps({"data": reply_views([answer("2", "Первый")], [answer("5", "Пятый")])}))
    assert [p["key"] for p in store.comments("t:1")] == ["2", "5"]


def test_replies_inside_post_from_chain():
    post = thread("1", "Сам пост", info=reply_views([answer("2", "Первый")])["media"]["text_post_app_info"])
    view = {"posts": {"edges": [{"node": post["thread_items"][0]["post"]}]}}
    assert [p["key"] for p in threads.parse(json.dumps(view), every=True)] == ["1", "2"]
    assert [p["key"] for p in threads.parse(json.dumps(view))] == ["1"]
    assert threads.parse(json.dumps(reply_views([answer("2", "Первый")]))) == []  # в ленте чужие ответы не нужны


def test_strange_answers():
    for text in ('{"posts": 5}', '{"posts": {"edges": [1, null]}}', '{"media": 3, "direct_replies": null}', '{"posts": {"edges": 7}}'):
        assert threads.parse(text, every=True) == []
    assert [p["key"] for p in threads.parse(t_body(thread("1")), every=True)] == ["1"]
