"""Переводы не делаются дважды, а чистка хранилища не мешает порядку ленты."""
from core import server
from core.store import Store
from samples import new_tweet, new_x_body

SUBS = "https://x.com/i/api/graphql/a/HomeLatestTimeline"


def test_translation_is_remembered_until_clear(tmp_path):
    store = Store(str(tmp_path / "a.db"))
    assert store.text("en", "ru", "Hello") is None
    store.text("en", "ru", "Hello", "Привет")
    assert store.text("en", "ru", "Hello") == "Привет"
    assert store.text("en", "uk", "Hello") is None
    assert Store(str(tmp_path / "a.db")).text("en", "ru", "Hello") == "Привет"
    store.clear("x")
    assert store.text("en", "ru", "Hello") is None


def test_translation_over_http(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", Store(str(tmp_path / "a.db")))
    client = server.create_app("k").test_client()
    client.set_cookie("key", "k", domain="127.0.0.1")
    ask = lambda **more: client.post("/api/texts", json={"from": "en", "to": "ru", "text": "Hi", **more}, base_url="http://127.0.0.1").json["done"]
    assert ask() is None
    assert ask(done="Привет") == "Привет"
    assert ask() == "Привет"


def test_positions_stay_unique_when_posts_repeat(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", Store(str(tmp_path / "a.db")))
    for ids in ("12", "123", "4132"):
        server.ingest("x", SUBS, "", "", "", new_x_body(*[new_tweet(i) for i in ids]), 1)
    rows = dict(server.store.db.execute("SELECT id, pos FROM feeds"))
    assert rows == {"x:1": 0, "x:2": 1, "x:3": 2, "x:4": 3}
