"""Bluesky: открытый протокол AT. Вход по паролю приложения, его можно отозвать в настройках Bluesky."""
import re
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

from ..net_http import Trouble, ask_json
from .base import answered, as_quote, clean_link, dig, host, new_person, new_post, safely, web_url, when

CONFIG = {
    "id": "b", "name": "Bluesky", "limit": 300, "color": "#0a66c8", "dark": "#6cb8ff",
    "sites": ["https://bsky.app"],
    "profile": "https://bsky.app/profile/{user}",
    "post_link": r"^/profile/([^/]+)/post/(\w+)", "person_link": r"^/profile/([^/]+)/?$",
    "names": r"@[\w-]+(?:\.[\w-]+)+", "short_codes": False, "own_notices": True, "media_hosts": [],
    "tabs": [{"id": "", "name": "Посты", "path": "", "flag": ""}, {"id": "replies", "name": "Ответы", "path": "", "flag": ""},
             {"id": "media", "name": "Медиа", "path": "", "flag": ""}],
    "feeds": ["subs", "me"], "can": ["like", "repost", "follow", "send", "reply", "search", "notices"],
    "login": "bluesky", "why": "Из рекомендаций Bluesky",
}
HOME = "https://bsky.social"
PUBLIC = "https://public.api.bsky.app"
DISCOVER = "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot"
POST = "app.bsky.feed.post"
VEILS = {"porn": "Материал для взрослых", "sexual": "Материал для взрослых", "nudity": "Обнажённое тело", "graphic-media": "Тяжёлые кадры",
         "gore": "Тяжёлые кадры", "!warn": "Предупреждение от модераторов", "!hide": "Скрыто модераторами"}


# ---------- Вход ----------
def login(data):
    name = str(data.get("user", "")).strip().lstrip("@").lower()
    password = str(data.get("password", "")).strip().lower()
    if not name:
        raise Trouble("failed", "Напишите своё имя в Bluesky")
    # Обычный пароль не принимаем намеренно: он открывает весь аккаунт
    if not re.fullmatch(r"[a-z0-9]{4}(-[a-z0-9]{4}){3}", password):
        raise Trouble("failed", "Нужен пароль приложения вида abcd-efgh-ijkl-mnop, а не пароль от аккаунта")
    if "@" not in name and "." not in name:
        name += ".bsky.social"
    pds = HOME if "@" in name else find_server(name)
    try:
        got = ask_json(f"{pds}/xrpc/com.atproto.server.createSession", body={"identifier": name, "password": password})
    except Trouble as e:
        if e.code in (400, 401):
            raise Trouble("failed", "Bluesky не принял имя или пароль приложения") from None
        raise
    return {"pds": server_of(got.get("didDoc")) or pds, "did": got["did"], "user": got["handle"], "access": got["accessJwt"], "refresh": got["refreshJwt"]}


def server_of(doc):
    for s in (doc or {}).get("service") or []:
        url = str(s.get("serviceEndpoint", ""))
        if str(s.get("id", "")).endswith("#atproto_pds") and url.startswith("https://"):
            return url.rstrip("/")
    return ""


def find_server(name):
    """У аккаунта может быть свой сервер. Не нашли — спрашиваем главный."""
    try:
        did = ask_json(f"{PUBLIC}/xrpc/com.atproto.identity.resolveHandle", {"handle": name})["did"]
        where = f"https://plc.directory/{did}" if did.startswith("did:plc:") else f"https://{did.removeprefix('did:web:')}/.well-known/did.json"
        return server_of(ask_json(where)) or HOME
    except (Trouble, KeyError):
        return HOME


def logout(s):
    ask_json(f"{s['pds']}/xrpc/com.atproto.server.deleteSession", token=s["refresh"], method="POST")


def call(s, name, params=None, body=None):
    for last in (False, True):
        token = s["access"]
        try:
            return ask_json(f"{s['pds']}/xrpc/{name}", params, body=body, token=token)
        except Trouble as e:
            if e.name not in ("ExpiredToken", "InvalidToken") and e.code != 401:
                raise
            if last:
                raise Trouble("login") from None
        renew(s, token)


def renew(s, old):
    with s.lock:
        if s["access"] != old:
            return  # другой запрос уже обновил
        try:
            got = ask_json(f"{s['pds']}/xrpc/com.atproto.server.refreshSession", token=s["refresh"], method="POST")
        except Trouble as e:
            raise Trouble("login" if e.code in (400, 401) else "failed", e.text) from None
        s.update(access=got["accessJwt"], refresh=got["refreshJwt"], user=got.get("handle") or s["user"])


# ---------- Чтение ----------
def feed(s, name, cursor):
    got = call(s, "app.bsky.feed.getFeed" if name == "me" else "app.bsky.feed.getTimeline",
               {"limit": 50, "cursor": cursor, **({"feed": DISCOVER} if name == "me" else {})})
    return safely(got.get("feed") or [], from_feed), got.get("cursor")


def thread(s, key, cursor):
    who, _, rkey = key.partition("/")
    top = call(s, "app.bsky.feed.getPostThread", {"uri": f"at://{who}/{POST}/{rkey}", "depth": 8, "parentHeight": 30}).get("thread") or {}
    if "post" not in top:
        return [], None
    nodes, up = [], top.get("parent")
    while up and "post" in up:
        nodes.insert(0, up)
        up = up.get("parent")

    def down(node):
        nodes.append(node)
        for r in node.get("replies") or []:
            if "post" in r and len(nodes) < 250:
                down(r)

    down(top)
    names = {n["post"]["uri"]: n["post"]["author"]["handle"] for n in nodes}
    posts = safely(nodes, lambda n: convert(n["post"], to=names.get(dig(n, "post", "record", "reply", "parent", "uri"), "")))
    for p in posts:
        if p["id"] == f"b:{key_of(top['post']['uri'])}":
            p.update(id=f"b:{key}", key=key)  # по ссылке пост открывают с именем автора вместо номера
        p["conv"] = key
    return posts, None


def follows(s, user):
    out, cursor = [], None
    for _ in range(20):  # до двух тысяч человек
        got = call(s, "app.bsky.graph.getFollows", {"actor": user, "limit": 100, "cursor": cursor})
        out += safely(got.get("follows") or [], convert_person)
        cursor = got.get("cursor")
        if not cursor:
            break
    return out


def person(s, user, tab, cursor):
    if tab == "following":
        return follows(s, user), [], None
    people = [] if cursor else [convert_person(call(s, "app.bsky.actor.getProfile", {"actor": user}))]
    kind = {"replies": "posts_with_replies", "media": "posts_with_media"}.get(tab, "posts_and_author_threads")
    got = call(s, "app.bsky.feed.getAuthorFeed", {"actor": user, "limit": 50, "cursor": cursor, "filter": kind, "includePins": "true" if not tab else None})
    posts = safely(got.get("feed") or [], from_feed)
    if tab:
        posts = [p for p in posts if not p["by"] and (p["media"] if tab == "media" else p["is_reply"])]
    return people, posts, got.get("cursor")


def find(s, kind, text, cursor):
    if kind == "u":
        got = call(s, "app.bsky.actor.searchActors", {"q": text, "limit": 25, "cursor": cursor})
        return safely(got.get("actors") or [], convert_person), [], got.get("cursor")
    got = call(s, "app.bsky.feed.searchPosts", {"q": text, "limit": 25, "sort": "top", "cursor": cursor})
    return [], safely(got.get("posts") or [], convert), got.get("cursor")


KINDS = {"like": "like", "like-via-repost": "like", "repost": "repost", "repost-via-repost": "repost", "follow": "follow", "reply": "reply", "mention": "reply", "quote": "reply"}


def notices(s, cursor):
    got = [n for n in call(s, "app.bsky.notification.listNotifications", {"limit": 60}).get("notifications") or [] if n.get("reason") in KINDS]
    about = lambda n: n["uri"] if KINDS[n["reason"]] == "reply" else n.get("reasonSubject", "")
    posts = views(s, [about(n) for n in got if f"/{POST}/" in about(n)])
    groups = {}
    for n in got:
        kind, who = KINDS[n["reason"]], n["author"]
        ts, post = when(n.get("indexedAt")), posts.get(about(n))
        if kind == "reply" and not post:
            continue
        # Лайки одного поста показываем одной строкой, новых читателей — по дням
        key = f"{kind}:{about(n) if kind != 'follow' else ts // 86400}"
        g = groups.setdefault(key, {"id": f"b:!{key}", "net": "b", "kind": kind, "text": "", "detail": "", "ts": ts, "people": [], "post": post})
        if kind != "reply":
            g["people"].append({"id": f"b:@{name_of(who)}", "name": who.get("displayName") or name_of(who), "avatar": web_url(who.get("avatar"))})
    return list(groups.values()), None


def views(s, uris):
    uris, out = list(dict.fromkeys(uris)), {}
    for i in range(0, len(uris), 25):
        for v in call(s, "app.bsky.feed.getPosts", {"uris": uris[i:i + 25]}).get("posts") or []:
            for p in safely([v], convert):
                out[v["uri"]] = p
    return out


# ---------- Действия ----------
def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def view_of(s, key):
    who, _, rkey = key.partition("/")
    found = call(s, "app.bsky.feed.getPosts", {"uris": [f"at://{who}/{POST}/{rkey}"]}).get("posts")
    if not found:
        raise Trouble("failed", "Пост удалён")
    return found[0]


def act(s, kind, target, on):
    if kind == "follow":
        who = call(s, "app.bsky.actor.getProfile", {"actor": target})
        done, subject, name = dig(who, "viewer", "following"), who["did"], "app.bsky.graph.follow"
    else:
        post = view_of(s, target)
        done, subject = dig(post, "viewer", kind), {"uri": post["uri"], "cid": post["cid"]}
        name = f"app.bsky.feed.{kind}"
    if on and not done:
        call(s, "com.atproto.repo.createRecord", body={"repo": s["did"], "collection": name, "record": {"$type": name, "subject": subject, "createdAt": now()}})
    elif not on and done:
        call(s, "com.atproto.repo.deleteRecord", body={"repo": s["did"], "collection": name, "rkey": done.rsplit("/", 1)[1]})


def send(s, text, reply_to):
    record = {"$type": POST, "text": text, "createdAt": now()}
    marks = facets(s, text)
    if marks:
        record["facets"] = marks
    if reply_to:
        up = view_of(s, reply_to)
        parent = {"uri": up["uri"], "cid": up["cid"]}
        record["reply"] = {"root": dig(up, "record", "reply", "root") or parent, "parent": parent}
    call(s, "com.atproto.repo.createRecord", body={"repo": s["did"], "collection": POST, "record": record})


def facets(s, text):
    """Ссылки, имена и метки Bluesky хранит отдельно от текста, их место считается в байтах."""
    out = []
    size = lambda i: len(text[:i].encode())

    def add(start, end, feature):
        out.append({"index": {"byteStart": size(start), "byteEnd": size(end)}, "features": [feature]})

    for m in re.finditer(r"https?://[^\s]+", text):
        url = m.group().rstrip(".,;:!?»\"'")
        if url.endswith(")") and "(" not in url:
            url = url[:-1]
        add(m.start(), m.start() + len(url), {"$type": "app.bsky.richtext.facet#link", "uri": url})
    for m in re.finditer(r"(?<![\w./@])@((?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,})", text):
        try:
            did = call(s, "com.atproto.identity.resolveHandle", {"handle": m[1].lower()})["did"]
        except (Trouble, KeyError):
            continue  # такого человека нет: останется просто текст
        add(m.start(), m.end(), {"$type": "app.bsky.richtext.facet#mention", "did": did})
    for m in re.finditer(r"(?<![\w&/])#(\w*[^\W\d]\w*)", text):
        add(m.start(), m.end(), {"$type": "app.bsky.richtext.facet#tag", "tag": m[1]})
    return out


# ---------- Разбор ----------
def key_of(uri):
    who, _, rkey = uri.removeprefix("at://").split("/")
    return f"{who}/{rkey}"


def name_of(author):
    handle = author.get("handle") or ""
    return handle if handle and handle != "handle.invalid" else author["did"]


def from_feed(item):
    reason = item.get("reason") or {}
    p = convert(item["post"], to=dig(item, "reply", "parent", "author", "handle") or "")
    if p and reason.get("$type", "").endswith("#reasonRepost"):
        p.update(by=reason["by"].get("displayName") or name_of(reason["by"]), at=when(reason.get("indexedAt")))
    if p and reason.get("$type", "").endswith("#reasonPin"):
        p["pinned"] = True
    return p


def convert(v, to="", quote=True):
    record, author, mine = v["record"], v["author"], v.get("viewer") or {}
    key, user = key_of(v["uri"]), name_of(author)
    media, link, quoted = convert_embed(v.get("embed") or {}, quote)
    langs = record.get("langs") or []
    above = dig(record, "reply", "parent", "uri") or ""
    bad = next((VEILS[x["val"]] for x in v.get("labels") or [] if x.get("val") in VEILS and not x.get("neg")), "")
    return new_post("b", key, url=f"https://bsky.app/profile/{user}/post/{key.split('/')[1]}", name=author.get("displayName") or user, user=user,
        avatar=web_url(author.get("avatar")), ts=min(filter(None, (when(record.get("createdAt")), when(v.get("indexedAt")), int(time.time())))),
        text=full_text(record), likes=v.get("likeCount") or 0, reposts=v.get("repostCount") or 0, replies=v.get("replyCount") or 0,
        liked=bool(mine.get("like")), reposted=bool(mine.get("repost")), lang=langs[0][:2] if len(langs) == 1 else "",
        media=media, link=link, quote=quoted, is_reply=bool(record.get("reply")), reply_to=answered(to if to != "handle.invalid" else "", user), veil=bad,
        up=f"b:{key_of(above)}" if above.count("/") == 4 else "")


def full_text(record):
    """Длинные ссылки в тексте сокращены, полный адрес лежит рядом."""
    raw = (record.get("text") or "").encode()
    links = [(dig(f, "index", "byteStart"), dig(f, "index", "byteEnd"), x.get("uri")) for f in record.get("facets") or [] for x in f.get("features") or []
             if x.get("$type", "").endswith("#link")]
    for start, end, uri in sorted((l for l in links if None not in l), reverse=True):
        shown = raw[start:end].decode(errors="replace").rstrip(".…")
        if 0 <= start < end <= len(raw) and web_url(uri) and shown and shown.removeprefix("https://").removeprefix("http://") in uri:
            raw = raw[:start] + clean_link(uri).encode() + raw[end:]
    return raw.decode(errors="replace")


def convert_embed(e, quote):
    kind = e.get("$type", "")
    if kind.startswith("app.bsky.embed.recordWithMedia"):
        media, link, _ = convert_embed(e.get("media") or {}, False)
        return media, link, convert_embed(e.get("record") or {}, quote)[2]
    if kind.startswith("app.bsky.embed.video"):
        size, where = e.get("aspectRatio") or {}, re.search(r"/watch/([^/]+)/([^/]+)/", e.get("playlist") or "")
        # Играет поток, а сохранить можно только исходный файл
        whole = f"{HOME}/xrpc/com.atproto.sync.getBlob?did={where[1]}&cid={where[2]}" if where else ""
        return [{"type": "gif" if e.get("presentation") == "gif" else "video", "url": web_url(e.get("playlist")), "poster": web_url(e.get("thumbnail")),
                 "w": size.get("width") or 0, "h": size.get("height") or 0, "alt": e.get("alt") or "", "sec": 0, "file": whole}], None, None
    if kind.startswith("app.bsky.embed.external"):
        x = e.get("external") or {}
        url = clean_link(x.get("uri"))
        if urlsplit(url).path.lower().endswith(".gif"):
            return [{"type": "photo", "url": url, "poster": "", "w": 0, "h": 0, "alt": x.get("description") or "GIF"}], None, None
        return [], {"url": url, "host": host(url), "title": x.get("title") or "", "image": web_url(x.get("thumb"))} if url else None, None
    if kind.startswith("app.bsky.embed.record"):
        r = e.get("record") or {}
        if not quote or "value" not in r or f"/{POST}/" not in r.get("uri", ""):
            return [], None, None
        return [], None, as_quote(convert({**r, "record": r["value"], "embed": (r.get("embeds") or [{}])[0]}, quote=False))
    media = [{"type": "photo", "url": web_url(i.get("fullsize")), "thumb": web_url(i.get("thumb")), "poster": "", "w": dig(i, "aspectRatio", "width") or 0,
              "h": dig(i, "aspectRatio", "height") or 0, "alt": i.get("alt") or ""} for i in e.get("images") or e.get("items") or [] if web_url(i.get("fullsize"))]
    return media, None, None


def convert_person(p):
    mine, user, proof = p.get("viewer") or {}, name_of(p), p.get("verification") or {}
    return new_person("b", user, url=f"https://bsky.app/profile/{user}", name=p.get("displayName") or user, avatar=web_url(p.get("avatar")), banner=web_url(p.get("banner")),
        about=p.get("description") or "", followers=p.get("followersCount"), follows=p.get("followsCount"), posts=p.get("postsCount"), following=bool(mine.get("following")),
        follows_you=bool(mine.get("followedBy")), verified="valid" in (proof.get("verifiedStatus"), proof.get("trustedVerifierStatus")), joined=when(p.get("createdAt")),
        site=web_url(p.get("website")))
