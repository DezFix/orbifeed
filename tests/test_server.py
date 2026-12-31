import pytest

from core import server
from core.opens import Opens
from core.store import Store
from samples import t_body, thread, tweet, x_body

X_SUBS = "https://x.com/i/api/graphql/a/HomeLatestTimeline"


@pytest.fixture
def client(tmp_path):
    server.store = Store(str(tmp_path / "feed.db"))
    server.opens = Opens(server.store)
    c = server.create_app("secret").test_client()
    c.base = {"base_url": "http://127.0.0.1:5000"}
    c.get("/open?key=secret", **c.base)
    return c


def test_needs_key_and_local_host(client):
    stranger = server.create_app("secret").test_client()
    assert stranger.get("/", **client.base).status_code == 403
    assert stranger.get("/open?key=wrong", **client.base).status_code == 403
    assert client.get("/", base_url="http://evil.example").status_code == 403
    assert client.get("/", **client.base).status_code == 200


def test_feeds_mix_networks_by_time(client):
    late = tweet("1", when="Wed Dec 30 12:00:00 +0000 2026")
    early = tweet("2", when="Wed Dec 30 08:00:00 +0000 2026")
    assert server.ingest("x", X_SUBS, "", "subs", "", x_body(late, early)) == 2
    assert server.ingest("t", "", "https://www.threads.com/following", "subs", "", t_body(thread("9"))) == 1
    assert [p["id"] for p in client.get("/api/feed/subs", **client.base).json] == ["x:1", "t:9", "x:2"]
    assert client.get("/api/feed/me", **client.base).json == []


def test_comments_only_from_this_conversation(client):
    reply = tweet("12", "Ответ", when="Wed Dec 30 11:00:00 +0000 2026", legacy={"in_reply_to_status_id_str": "11", "conversation_id_str": "11"})
    other = tweet("13", "Чужое", when="Wed Dec 30 11:00:00 +0000 2026", legacy={"in_reply_to_status_id_str": "5", "conversation_id_str": "5"})
    server.ingest("x", "TweetDetail", "", "", "x:11", x_body(tweet("11"), reply, other))
    got = client.get("/api/post/x:11", **client.base).json
    assert got["post"]["id"] == "x:11"
    assert [c["id"] for c in got["comments"]] == ["x:12"]


def test_like_changes_ranking_and_can_be_undone(client):
    a = tweet("1", user="fav", when="Wed Dec 30 08:00:00 +0000 2026")
    b = tweet("2", user="other", when="Wed Dec 30 09:00:00 +0000 2026")
    server.ingest("x", "HomeTimeline", "", "me", "", x_body(b, a))
    order = lambda: [p["id"] for p in client.get("/api/feed/me", **client.base).json]
    assert order() == ["x:2", "x:1"]
    client.post("/api/liked", json={"id": "x:1", "on": True}, **client.base)
    first = client.get("/api/feed/me", **client.base).json[0]
    assert (first["id"], first["liked"], first["likes"], bool(first["why"])) == ("x:1", True, 6, True)
    client.post("/api/liked", json={"id": "x:1", "on": False}, **client.base)
    assert order() == ["x:2", "x:1"]


def test_saved_survives_clear(client):
    server.ingest("x", X_SUBS, "", "subs", "", x_body(tweet("1"), tweet("2")))
    client.post("/api/save", json={"id": "x:1", "on": True}, **client.base)
    client.post("/api/clear", json={}, **client.base)
    assert client.get("/api/feed/subs", **client.base).json == []
    assert [p["id"] for p in client.get("/api/saved", **client.base).json] == ["x:1"]
    client.post("/api/save", json={"id": "x:1", "on": False}, **client.base)
    assert client.get("/api/saved", **client.base).json == []


def test_logout_clears_one_network(client):
    server.ingest("x", X_SUBS, "", "subs", "", x_body(tweet("1")))
    server.ingest("t", "", "/following", "subs", "", t_body(thread("9")))
    client.post("/api/clear", json={"net": "x"}, **client.base)
    assert [p["id"] for p in client.get("/api/feed/subs", **client.base).json] == ["t:9"]


def test_network_order_is_kept(client):
    page = client.get("/", **client.base).text
    assert page.index('"x": {') < page.index('"t": {')


def test_prefs_are_kept(client):
    client.post("/api/prefs", json={"theme": "dark"}, **client.base)
    assert server.store.prefs() == {"theme": "dark"}
