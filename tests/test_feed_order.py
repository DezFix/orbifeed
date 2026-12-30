import sqlite3

import pytest
from core import server
from core.store import Store
from samples import t_body, thread, tweet, x_body

OLD, NEW = "Tue Dec 29 10:00:00 +0000 2026", "Wed Dec 30 10:00:00 +0000 2026"


@pytest.fixture
def store(tmp_path, monkeypatch):
    fresh = Store(str(tmp_path / "a.db"))
    monkeypatch.setattr(server, "store", fresh)
    return fresh


def me(round, *tweets):
    server.ingest("x", "HomeTimeline", "", "me", "", x_body(*tweets), round)


def test_refresh_puts_new_posts_on_top_even_if_they_are_old(store):
    me(1, tweet("1", when=NEW), tweet("2", when=NEW))
    me(2, tweet("3", when=OLD), tweet("1", when=NEW))
    me(2, tweet("4", when=OLD))  # догрузили при листании
    assert [(p["key"], p["now"]) for p in store.feed("me")] == [("3", True), ("4", True), ("1", False), ("2", False)]
    me(3, tweet("3", when=OLD))  # сеть прислала только знакомое
    assert not any(p["now"] for p in store.feed("me"))
    assert [p["key"] for p in store.feed("me")] == ["3", "4", "1", "2"]


def test_networks_take_turns_and_liked_author_rises(store):
    me(1, *[tweet(str(i), user=f"u{i}") for i in range(4)])
    server.ingest("t", "", "/for_you", "me", "", t_body(thread("8"), thread("9")), 1)
    assert [p["net"] for p in store.feed("me")][:4] == ["x", "t", "x", "t"]
    store.set_liked("x:3", True)
    assert store.feed("me")[0]["id"] == "x:3"
    assert store.feed("me", "net")[0]["id"] == "x:0"


def test_old_storage_still_opens(tmp_path):
    path = str(tmp_path / "old.db")
    db = sqlite3.connect(path)
    db.executescript("CREATE TABLE feeds(feed TEXT, id TEXT, seen REAL, PRIMARY KEY(feed, id)); INSERT INTO feeds VALUES('me', 'x:1', 5);")
    db.close()
    assert Store(path).feed("me") == []
    assert Store(path).feed("subs") == []
