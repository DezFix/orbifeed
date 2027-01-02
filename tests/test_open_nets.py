"""Сети с открытым доступом: весь путь через поддельный сервер на этом же компьютере."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest

from core import net_http, server
from core.nets import OPEN, bluesky, mastodon, rss
from core.nets.base import plain
from core.opens import Opens
from core.store import Store

ME = "did:plc:me"


def view(rkey, text="Привет", handle="anna.bsky.social", did="did:plc:anna", at="2026-12-30T10:00:00.000Z", **more):
    record = {"$type": "app.bsky.feed.post", "text": text, "createdAt": at, **more.pop("record", {})}
    return {"uri": f"at://{did}/app.bsky.feed.post/{rkey}", "cid": f"cid{rkey}", "author": {"did": did, "handle": handle, "displayName": "Анна"}, "record": record,
            "indexedAt": at, "likeCount": 2, "viewer": {}, **more}


def status(n, text="<p>Привет</p>", acct="bob@far.example", **more):
    return {"id": str(n), "created_at": f"2026-12-30T10:00:{n % 60:02}.000Z", "url": f"https://far.example/@bob/{n}", "account": {"id": "7", "username": "bob", "acct": acct, "display_name": "Боб"},
            "content": text, "media_attachments": [], "mentions": [], "favourites_count": 1, "visibility": "public", **more}


class Fake:
    """routes: «GET /путь» -> функция(запрос) -> данные или (код, данные, заголовки)."""

    def __init__(self):
        self.routes, self.asked, fake = {}, [], self

        class Handler(BaseHTTPRequestHandler):
            def answer(self):
                u = urlsplit(self.path)
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
                body = json.loads(raw) if "json" in self.headers.get("Content-Type", "") else {k: v[0] for k, v in parse_qs(raw).items()}
                ask = {"path": u.path, "query": {k: v[0] for k, v in parse_qs(u.query).items()}, "body": body, "token": (self.headers.get("Authorization") or "").removeprefix("Bearer "), "headers": self.headers}
                fake.asked.append((f"{self.command} {u.path}", ask))
                got = fake.routes.get(f"{self.command} {u.path}", lambda _: (404, {"error": "NotFound"}, {}))(ask)
                code, data, head = got if isinstance(got, tuple) else (200, got, {})
                if code == 0:
                    return self.connection.close()  # сервер оборвал связь
                data = data if isinstance(data, bytes) else json.dumps(data).encode()
                self.send_response(code)
                for k, v in {"Content-Length": str(len(data)), **head}.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = answer

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def count(self, name):
        return sum(n == name for n, _ in self.asked)

    def last(self, name):
        return [a for n, a in self.asked if n == name][-1]


@pytest.fixture
def fake():
    f = Fake()
    yield f
    f.server.shutdown()
    f.server.server_close()


@pytest.fixture
def opens(tmp_path):
    return Opens(Store(str(tmp_path / "feed.db")))


@pytest.fixture
def sky(opens, fake):
    opens._enter("b", {"pds": fake.url, "did": ME, "user": "me.bsky.social", "access": "old", "refresh": "again"})
    return opens


@pytest.fixture
def masto(opens, fake):
    opens._enter("m", {"server": fake.url, "client_id": "c", "client_secret": "s", "token": "tok", "user": "me", "me": "1", "limit": 500})
    return opens


ids = lambda opens, feed="subs": [p["id"] for p in opens.store.feed(feed)]
X = "/xrpc/app.bsky.feed."


def test_configs_are_alike():
    assert {frozenset(m.CONFIG) for m in OPEN.values()} == {frozenset(bluesky.CONFIG)}
    assert set(server.public_nets()["x"]) == set(server.public_nets()["b"])
    assert [n["id"] for n in json.loads(server.nets_json())] == ["x", "t", "i"]  # оболочка новых сетей не касается


def test_bluesky_refreshes_key_once_and_keeps_it(sky, fake):
    fake.routes["GET " + X + "getTimeline"] = lambda a: {"feed": [{"post": view("1")}], "cursor": "c1"} if a["token"] == "new" else (400, {"error": "ExpiredToken"}, {})
    fake.routes["POST /xrpc/com.atproto.server.refreshSession"] = lambda a: {"accessJwt": "new", "refreshJwt": "again2", "handle": "me.bsky.social"} if a["token"] == "again" else (400, {"error": "ExpiredToken"}, {})
    assert sky.run("b", "refresh", {"feed": "subs", "round": 5}) == {"ok": True, "count": 1}
    assert ids(sky) == ["b:did:plc:anna/1"]
    assert fake.count("POST /xrpc/com.atproto.server.refreshSession") == 1
    assert sky.store.accounts()["b"]["refresh"] == "again2"
    assert "again2" not in json.dumps(sky.accounts()) and "new" not in json.dumps(sky.accounts())


def test_bluesky_lost_login(sky, fake):
    refuse = lambda a: (400, {"error": "ExpiredToken"}, {})
    fake.routes["GET " + X + "getTimeline"] = fake.routes["POST /xrpc/com.atproto.server.refreshSession"] = refuse
    assert sky.run("b", "refresh", {"feed": "subs"})["state"] == "login"
    assert not sky.accounts()["b"]["on"] and sky.store.accounts() == {}


def test_more_skips_known_pages_and_keeps_old_place(sky, fake):
    pages = {None: (["4", "3"], "a"), "a": (["2", "1"], "b"), "b": (["0"], None)}
    def timeline(a):
        keys, cursor = pages[a["query"].get("cursor")]
        return {"feed": [{"post": view(k, at=f"2026-12-30T10:0{k}:00Z")} for k in keys], **({"cursor": cursor} if cursor else {})}
    fake.routes["GET " + X + "getTimeline"] = timeline
    more = lambda: sky.run("b", "more", {"what": "subs"})["count"]
    sky.run("b", "refresh", {"feed": "subs"})
    assert more() == 2
    sky.run("b", "refresh", {"feed": "subs"})  # нового нет: место листания не сбилось
    assert more() == 1 and len(ids(sky)) == 5
    assert more() == 0


def test_refresh_loads_half_a_day(sky, fake):
    import time
    from datetime import datetime, timezone
    at = lambda hours: datetime.fromtimestamp(time.time() - hours * 3600, timezone.utc).isoformat()
    def timeline(a):
        n = int(a["query"].get("cursor") or 0)
        return {"feed": [{"post": view(f"p{n}", at=at(n * 5 + 1))}], "cursor": str(n + 1)}
    fake.routes["GET " + X + "getTimeline"] = timeline
    assert sky.run("b", "refresh", {"feed": "subs"})["count"] == 4  # 1, 6, 11 и 16 часов назад
    assert sky.run("b", "refresh", {"feed": "subs"})["count"] == 0 and fake.count("GET " + X + "getTimeline") == 5
    sky.run("b", "more", {"what": "subs"})
    assert fake.last("GET " + X + "getTimeline")["query"]["cursor"] == "4"


def test_limit_stops_requests(sky, fake):
    fake.routes["GET " + X + "getTimeline"] = lambda a: (429, {"error": "RateLimitExceeded"}, {"Retry-After": "120"})
    first = sky.run("b", "refresh", {"feed": "subs"})
    assert first["state"] == "limited" and first["until"]
    assert sky.run("b", "refresh", {"feed": "subs"})["state"] == "limited"
    assert fake.count("GET " + X + "getTimeline") == 1


def test_bluesky_thread_by_link(sky, fake):
    root = {"uri": "at://did:plc:anna/app.bsky.feed.post/1", "cid": "cid1"}
    answer = lambda k, up: view(k, handle="boris.example", did="did:plc:b", at="2026-12-30T11:00:00Z", record={"reply": {"root": root, "parent": {"uri": up, "cid": "c"}}})
    fake.routes["GET " + X + "getPostThread"] = lambda a: {"thread": {"post": view("1"), "replies": [{"post": answer("2", root["uri"]), "replies": [{"$type": "app.bsky.feed.defs#blockedPost"}]}]}}
    assert sky.run("b", "visit", {"what": "b:anna.bsky.social/1"})["count"] == 1
    assert sky.store.post("b:anna.bsky.social/1")["text"] == "Привет"
    [c] = sky.store.comments("b:anna.bsky.social/1")
    assert (c["user"], c["reply_to"]) == ("boris.example", "anna.bsky.social")


def test_bluesky_like_unlike_and_reply(sky, fake):
    mine = {}
    fake.routes["GET " + X + "getPosts"] = lambda a: {"posts": [view("1", viewer=dict(mine))]}
    fake.routes["POST /xrpc/com.atproto.repo.createRecord"] = lambda a: {"uri": "at://did:plc:me/app.bsky.feed.like/z9"}
    fake.routes["POST /xrpc/com.atproto.repo.deleteRecord"] = lambda a: {}
    like = lambda on: sky.run("b", "act", {"kind": "like", "id": "b:did:plc:anna/1", "on": on})["ok"]
    assert like(True)
    assert fake.last("POST /xrpc/com.atproto.repo.createRecord")["body"]["record"]["subject"] == {"uri": "at://did:plc:anna/app.bsky.feed.post/1", "cid": "cid1"}
    mine["like"] = "at://did:plc:me/app.bsky.feed.like/z9"
    assert like(True) and fake.count("POST /xrpc/com.atproto.repo.createRecord") == 1  # уже стоит
    assert like(False) and fake.last("POST /xrpc/com.atproto.repo.deleteRecord")["body"]["rkey"] == "z9"
    fake.routes["GET /xrpc/com.atproto.identity.resolveHandle"] = lambda a: {"did": "did:plc:anna"}
    text = "Море @anna.bsky.social https://a.example/b. #лето"
    assert sky.run("b", "send", {"text": text, "reply": "b:did:plc:anna/1"})["ok"]
    record = fake.last("POST /xrpc/com.atproto.repo.createRecord")["body"]["record"]
    assert record["reply"]["root"] == record["reply"]["parent"] == {"uri": "at://did:plc:anna/app.bsky.feed.post/1", "cid": "cid1"}
    cut = [text.encode()[f["index"]["byteStart"]:f["index"]["byteEnd"]].decode() for f in record["facets"]]
    assert cut == ["https://a.example/b", "@anna.bsky.social", "#лето"]


def test_post_is_never_sent_twice(sky, fake):
    fake.routes["POST /xrpc/com.atproto.repo.createRecord"] = lambda a: (0, b"", {})
    assert sky.run("b", "send", {"text": "Раз"})["state"] == "unsure"
    fake.routes["POST /xrpc/com.atproto.repo.createRecord"] = lambda a: (502, b"", {})
    assert sky.run("b", "send", {"text": "Раз"})["state"] == "unsure"
    assert fake.count("POST /xrpc/com.atproto.repo.createRecord") == 2


def test_bluesky_wants_app_password(opens, fake, monkeypatch):
    monkeypatch.setattr(bluesky, "PUBLIC", fake.url)
    monkeypatch.setattr(bluesky, "HOME", fake.url)
    assert "пароль приложения" in opens.run("b", "login", {"user": "anna", "password": "qwerty123"})["text"]
    assert not fake.asked  # обычный пароль никуда не ушёл
    fake.routes["POST /xrpc/com.atproto.server.createSession"] = lambda a: {"did": ME, "handle": a["body"]["identifier"], "accessJwt": "a", "refreshJwt": "r"}
    assert opens.run("b", "login", {"user": "@Anna", "password": "abcd-efgh-ijkl-mnop"})["ok"]
    assert opens.accounts()["b"] == {"on": True, "user": "anna.bsky.social"}
    assert "abcd-efgh" not in json.dumps(opens.store.accounts())


def test_bluesky_embeds_and_labels():
    pic = {"$type": "app.bsky.embed.images#view", "images": [{"fullsize": "https://c/f.jpg", "thumb": "https://c/t.jpg", "alt": "Море", "aspectRatio": {"width": 4, "height": 3}}]}
    quoted = {"$type": "app.bsky.embed.record#viewRecord", **{k: v for k, v in view("2", "Цитата").items() if k != "record"}, "value": view("2", "Цитата")["record"]}
    p = bluesky.convert(view("1", embed={"$type": "app.bsky.embed.recordWithMedia#view", "media": pic, "record": {"$type": "app.bsky.embed.record#view", "record": quoted}}, labels=[{"val": "porn"}]))
    assert (p["media"][0]["alt"], p["quote"]["text"], p["veil"]) == ("Море", "Цитата", "Материал для взрослых")
    text = "Вот site.example/dlin… смотри"
    at = len("Вот ".encode()), len("Вот site.example/dlin…".encode())
    p = bluesky.convert(view("1", text, record={"facets": [{"index": {"byteStart": at[0], "byteEnd": at[1]}, "features": [{"$type": "app.bsky.richtext.facet#link", "uri": "https://site.example/dlinno?utm_source=x"}]}]}))
    assert p["text"] == "Вот https://site.example/dlinno смотри"


def test_bluesky_notices_are_grouped(sky, fake):
    note = lambda who, reason, uri: {"uri": uri, "reason": reason, "reasonSubject": "at://did:plc:me/app.bsky.feed.post/1", "indexedAt": "2026-12-30T10:00:00Z", "author": {"did": f"did:plc:{who}", "handle": f"{who}.example"}}
    fake.routes["GET /xrpc/app.bsky.notification.listNotifications"] = lambda a: {"notifications": [note("a", "like", "at://x/l/1"), note("b", "like", "at://x/l/2"), note("c", "follow", "at://x/f/1"), note("d", "starterpack-joined", "at://x/s/1")]}
    fake.routes["GET " + X + "getPosts"] = lambda a: {"posts": [view("1", "Мой пост", did=ME)]}
    sky.run("b", "visit", {"what": "b:!"})
    got = {n["kind"]: n for n in sky.store.notices()}
    assert set(got) == {"like", "follow"} and [p["id"] for p in got["like"]["people"]] == ["b:@a.example", "b:@b.example"] and got["like"]["post"]["text"] == "Мой пост"


def test_mastodon_login(opens, fake, monkeypatch):
    monkeypatch.setattr(mastodon, "server_name", lambda text: fake.url)
    fake.routes.update({"POST /api/v1/apps": lambda a: {"client_id": "id", "client_secret": "sec"}, "POST /oauth/token": lambda a: {"access_token": "tok"},
                        "GET /api/v1/accounts/verify_credentials": lambda a: {"id": "1", "acct": "me"}, "GET /api/v2/instance": lambda a: {"configuration": {"statuses": {"max_characters": 5000}}}})
    q = parse_qs(urlsplit(opens.run("m", "login", {"server": "x"})["open"]).query)
    assert "Вход прервался" in opens.run("m", "finish", {"url": "orbifeed://login?code=1&state=чужое"})["text"]
    done = f"orbifeed://login?code=one&state={q['state'][0]}"
    assert opens.run("m", "finish", {"url": done})["ok"]
    assert fake.last("POST /oauth/token")["body"]["code"] == "one" and q["code_challenge_method"] == ["S256"]
    assert opens.accounts()["m"] == {"on": True, "user": "me", "server": fake.url, "limit": 5000}
    assert not opens.run("m", "finish", {"url": done})["ok"]  # второй раз тот же код не годится
    opens.run("m", "logout", {})
    assert fake.last("POST /oauth/revoke")["body"]["token"] == "tok" and not opens.accounts()["m"]["on"]


@pytest.mark.parametrize("given,want", [("Mastodon.Social", "https://mastodon.social"), ("https://mas.to/@bob", "https://mas.to"), ("@bob@mas.to", "https://mas.to")])
def test_mastodon_server(given, want):
    assert mastodon.server_name(given) == want


def test_mastodon_feed_and_boost(masto, fake):
    fake.routes["GET /api/v1/timelines/home"] = lambda a: [status(9, "", acct="kate", reblog=status(3, "<p>Раз<br>два</p><p>Три</p>")), status(8, spoiler_text="Кино")] if "max_id" not in a["query"] else []
    masto.run("m", "refresh", {"feed": "subs"})
    first, second = masto.store.feed("subs")
    boost = first if first["by"] else second
    hidden = second if first["by"] else first
    assert (boost["id"], boost["text"], boost["user"], boost["by"]) == ("m:3", "Раз\nдва\n\nТри", "bob@far.example", "Боб")
    assert (hidden["veil"], hidden["veil_all"]) == ("Кино", True)
    masto.run("m", "more", {"what": "subs"})
    assert fake.last("GET /api/v1/timelines/home")["query"]["max_id"] == "8" and fake.asked[0][1]["token"] == "tok"


def test_mastodon_private_reply_stays_private(masto, fake):
    fake.routes["GET /api/v1/statuses/5"] = lambda a: status(5, visibility="direct")
    fake.routes["POST /api/v1/statuses"] = lambda a: status(6)
    assert masto.run("m", "send", {"text": "Ответ", "reply": "m:5"})["ok"]
    sent = fake.last("POST /api/v1/statuses")
    assert sent["body"] == {"status": "@bob@far.example Ответ", "in_reply_to_id": "5", "visibility": "direct"} and sent["headers"]["Idempotency-Key"]


def test_mastodon_person_and_act(masto, fake):
    who = {"id": "7", "username": "bob", "acct": "bob@far.example", "display_name": "Боб :cat:", "emojis": [{"shortcode": "cat"}], "followers_count": 3, "note": "<p>О себе</p>"}
    fake.routes.update({"GET /api/v1/accounts/lookup": lambda a: who, "GET /api/v1/accounts/relationships": lambda a: [{"id": "7", "following": True}],
                        "GET /api/v1/accounts/7/statuses": lambda a: [status(1)] if "pinned" in a["query"] else [status(2), status(1)], "POST /api/v1/accounts/7/unfollow": lambda a: {}, "POST /api/v1/statuses/2/reblog": lambda a: {}})
    masto.run("m", "visit", {"what": "m:@bob@far.example"})
    got = masto.store.person("m:@bob@far.example")
    assert (got["person"]["name"], got["person"]["following"], got["person"]["about"]) == ("Боб", True, "О себе")
    assert [(p["id"], p["pin"]) for p in got["posts"]] == [("m:1", True), ("m:2", False)]
    assert masto.run("m", "act", {"kind": "follow", "id": "m:@bob@far.example", "on": False})["ok"]
    assert masto.run("m", "act", {"kind": "repost", "id": "m:2", "on": True})["ok"]


def test_mastodon_html():
    text = plain('<p>Привет <a href="https://far.example/@bob" class="u-url mention">@<span>bob</span></a> <a href="https://s.example/long/path"><span class="invisible">https://</span><span>s.example/lo</span></a> <a href="https://s/tags/a">#<span>метка</span></a></p>'
                 '<p class="quote-inline">RE: <a href="x">x</a></p><p>5 &lt; 6</p><script>alert(1)</script>', {"https://far.example/@bob": "@bob@far.example"})[0]
    assert text == "Привет @bob@far.example https://s.example/long/path #метка\n\n5 < 6"


FEED = """<?xml version="1.0" encoding="windows-1251"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Блог</title><link>https://blog.example/</link>
<item><title>Первая&nbsp;запись</title><link>https://blog.example/1?utm_source=rss</link><guid>1</guid><pubDate>Wed, 30 Dec 2026 10:00:00 +0300</pubDate><description><![CDATA[<img src="http://blog.example/a.jpg"><p>Текст</p>]]></description></item>
<item><title>Без даты</title><link>/2</link></item></channel></rss>""".encode("cp1251")


def test_rss_add_refresh_remove(opens, fake):
    fake.routes["GET /"] = lambda a: (200, b'<html><link rel="alternate" type="application/rss+xml" href="/comments/feed"><link rel="alternate" type="application/rss+xml" href="/lenta"></html>', {})
    fake.routes["GET /lenta"] = lambda a: (304, b"", {}) if a["headers"].get("If-None-Match") == '"v1"' else (200, FEED, {"ETag": '"v1"'})
    assert opens.run("r", "add", {"url": fake.url})["count"] == 2
    assert not opens.run("r", "add", {"url": fake.url})["ok"]  # уже есть
    posts = {p["text"]: p for p in opens.store.feed("subs")}
    first = posts["Первая запись\n\nТекст"]
    assert (first["user"], first["ts"], first["url"], first["link"]["image"]) == ("blog.example", 1798614000, "https://blog.example/1", "https://blog.example/a.jpg")
    was = posts["Без даты"]["ts"]
    assert was > 0 and posts["Без даты"]["url"] == "https://blog.example/2"
    assert opens.run("r", "refresh", {"feed": "subs"}) == {"ok": True, "count": 0}
    assert opens.run("r", "refresh", {"feed": "subs"})["ok"]  # второй раз сайт ответил «не менялось»
    assert not opens.accounts()["r"]["sources"][0]["bad"]
    assert {p["text"]: p["ts"] for p in opens.store.feed("subs")}["Без даты"] == was
    opens.run("r", "remove", {"user": "blog.example"})
    assert ids(opens) == [] and not opens.accounts()["r"]["on"]


def test_rss_atom_and_bombs():
    atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><link rel="self" href="/x"/><link href="https://a.example/"/><entry><id>t:1</id><title>T</title><link href="/p"/><updated>2026-12-30T10:00:00Z</updated><summary>S</summary></entry></feed>'
    got = rss.parse(atom, "https://a.example/x")
    assert (got["site"], got["items"][0]["url"], got["items"][0]["text"], got["items"][0]["ts"]) == ("https://a.example/", "https://a.example/p", "T\n\nS", 1798624800)
    assert rss.parse(b'<!DOCTYPE a [<!ENTITY b "bb">]><rss><channel><title>&b;</title></channel></rss>', "https://a.example/") is None
    assert rss.parse(b"<html></html>", "https://a.example/") is None


def test_token_does_not_follow_redirect(fake):
    fake.routes["GET /a"] = lambda a: (302, b"", {"Location": fake.url.replace("127.0.0.1", "localhost") + "/b"})
    fake.routes["GET /b"] = lambda a: {}
    with pytest.raises(net_http.Trouble):
        net_http.ask_json(fake.url + "/a", token="secret")
    assert fake.count("GET /b") == 0


def test_bad_addresses():
    for url in ("https://не адрес", "file:///etc/passwd", "https://", "ftp://a.example"):
        with pytest.raises(net_http.Trouble):
            net_http.ask(url)
    assert net_http.ascii_url("https://пример.рф/я?q=а") == "https://xn--e1afmkfd.xn--p1ai/%D1%8F?q=%D0%B0"


def test_endpoint(opens, tmp_path):
    server.store, server.opens = opens.store, opens
    c = server.create_app("secret").test_client()
    at = {"base_url": "http://127.0.0.1:5000"}
    assert c.post("/api/net/r/refresh", json={"feed": "subs"}, **at).status_code == 403
    c.get("/open?key=secret", **at)
    assert c.post("/api/net/r/refresh", json={"feed": "subs"}, **at).json["state"] == "login"
    assert c.post("/api/net/x/refresh", json={}, **at).status_code == 404
    assert c.post("/api/net/r/_enter", json={}, **at).json["ok"] is False
    assert c.get("/api/post/b:did:plc:anna%2F1", **at).json == {"comments": [], "post": None}


def test_who_i_follow(sky, masto, fake):
    page = lambda a: {"follows": [{"did": "d2", "handle": "b.example"}]} if a["query"].get("cursor") else {"follows": [{"did": "d1", "handle": "a.example"}], "cursor": "2"}
    fake.routes["GET /xrpc/app.bsky.graph.getFollows"] = page
    got = sky.run("b", "visit", {"what": "b:@Me.example/following"})
    assert got.get("count") == 2, got
    got = sky.store.follows("b", "me.example")
    assert [p["user"] for p in got["people"]] == ["a.example", "b.example"] and got["guess"] is False
    # Отписались в приложении, а потом и сеть прислала новый список целиком
    sky.store.set_following("b:@a.example", False)
    assert [p["user"] for p in sky.store.follows("b", "me.example")["people"]] == ["b.example"]
    fake.routes["GET /xrpc/app.bsky.graph.getFollows"] = lambda a: {"follows": [{"did": "d3", "handle": "c.example"}]}
    sky.run("b", "visit", {"what": "b:@me.example/following"})
    assert [p["user"] for p in sky.store.follows("b", "me.example")["people"]] == ["c.example"]


def test_who_i_follow_mastodon_pages(masto, fake):
    human = lambda n: {"id": n, "acct": f"p{n}", "username": f"p{n}", "display_name": ""}
    fake.routes["GET /api/v1/accounts/lookup"] = lambda a: human("1")
    fake.routes["GET /api/v1/accounts/1/following"] = lambda a: [human("3")] if a["query"].get("max_id") else (
        200, [human("2")], {"Link": f'<{fake.url}/api/v1/accounts/1/following?limit=80&max_id=77>; rel="next", <{fake.url}/x?since_id=9>; rel="prev"'})
    masto.run("m", "visit", {"what": "m:@p1/following"})
    assert [p["user"] for p in masto.store.follows("m", "p1")["people"]] == ["p2", "p3"]
    assert fake.last("GET /api/v1/accounts/1/following")["query"]["max_id"] == "77"
