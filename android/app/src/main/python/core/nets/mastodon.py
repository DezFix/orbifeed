"""Mastodon: много отдельных серверов с одним открытым API. Вход идёт на странице своего сервера."""
import base64
import hashlib
import json
import re
import secrets
import uuid
from urllib.parse import parse_qs, urlencode, urlsplit

from ..net_http import Trouble, ask, ask_json
from .base import answered, as_quote, clean_link, dig, host, new_person, new_post, plain, safely, web_url, when

CONFIG = {
    "id": "m", "name": "Mastodon", "limit": 500, "color": "#563acc", "dark": "#a99bff",
    "sites": [],  # свой сервер станет известен после входа
    "profile": "{server}/@{user}",
    "post_link": r"^/@[^/]+/(\d+)", "person_link": r"^/@([\w.-]+(?:@[\w.-]+)?)/?$",
    "names": r"@\w(?:[\w.-]*\w)?(?:@[\w-]+(?:\.[\w-]+)+)?", "short_codes": False, "own_notices": True, "media_hosts": [],
    "tabs": [{"id": "", "name": "Посты", "path": "", "flag": ""}, {"id": "replies", "name": "Ответы", "path": "", "flag": ""},
             {"id": "media", "name": "Медиа", "path": "", "flag": ""}],
    "feeds": ["subs", "me"], "can": ["like", "repost", "follow", "send", "reply", "search", "notices"],
    "login": "mastodon", "why": "Популярное в Mastodon",
}
BACK = "orbifeed://login"  # этот адрес перехватывает окно входа
SCOPES = "read:accounts read:follows read:notifications read:search read:statuses write:favourites write:follows write:statuses"
waiting = {}  # начатые входы: state -> данные приложения


# ---------- Вход ----------
def server_name(text):
    """mastodon.social, https://mastodon.social/@имя или @имя@mastodon.social."""
    text = re.sub(r"^https?://", "", str(text).strip().lower()).split("/")[0].split("@")[-1]
    if not re.fullmatch(r"(?:[\w-]+\.)+[\w-]{2,}", text):
        raise Trouble("failed", "Напишите адрес сервера, например mastodon.social")
    return "https://" + text.encode("idna").decode()


def login(data):
    server = server_name(data.get("server", ""))
    try:
        app = ask_json(f"{server}/api/v1/apps", form={"client_name": "Orbifeed", "redirect_uris": BACK, "scopes": SCOPES, "website": "https://github.com/DezFix/orbifeed"})
        ids = app["client_id"], app["client_secret"]
    except (Trouble, KeyError, TypeError):
        raise Trouble("failed", f"{host(server)} не ответил как сервер Mastodon. Проверьте адрес") from None
    state, proof = secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    waiting.clear()
    waiting[state] = {"server": server, "client_id": ids[0], "client_secret": ids[1], "proof": proof}
    challenge = base64.urlsafe_b64encode(hashlib.sha256(proof.encode()).digest()).rstrip(b"=").decode()
    return {"open": f"{server}/oauth/authorize?" + urlencode({"response_type": "code", "client_id": ids[0], "redirect_uri": BACK, "scope": SCOPES,
                                                              "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})}


def finish(url):
    """Сервер вернул человека в приложение с одноразовым кодом."""
    q = {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}
    app = waiting.pop(q.get("state", ""), None)
    if not app:
        raise Trouble("failed", "Вход прервался. Начните ещё раз")
    if "code" not in q:
        raise Trouble("failed", "Вы не разрешили вход")
    got = ask_json(f"{app['server']}/oauth/token", form={"grant_type": "authorization_code", "code": q["code"], "client_id": app["client_id"],
                   "client_secret": app["client_secret"], "redirect_uri": BACK, "code_verifier": app["proof"], "scope": SCOPES})
    s = {"server": app["server"], "client_id": app["client_id"], "client_secret": app["client_secret"], "token": got["access_token"]}
    me = call(s, "accounts/verify_credentials")
    try:
        limit = int(dig(ask_json(f"{app['server']}/api/v2/instance"), "configuration", "statuses", "max_characters") or 500)
    except (Trouble, ValueError):
        limit = 500
    return {**s, "user": me["acct"], "me": me["id"], "limit": limit}


def logout(s):
    ask_json(f"{s['server']}/oauth/revoke", form={"client_id": s["client_id"], "client_secret": s["client_secret"], "token": s["token"]})


def call(s, path, params=None, version=1, **more):
    return ask_json(f"{s['server']}/api/v{version}/{path}", params, token=s["token"], **more)


# ---------- Чтение ----------
def feed(s, name, cursor):
    if name == "me":
        start = int(cursor or 0)
        got = call(s, "trends/statuses", {"limit": 40, "offset": start or None})
        return safely(got, convert), str(start + 40) if len(got) >= 20 else None
    got = call(s, "timelines/home", {"limit": 40, "max_id": cursor})
    return safely(got, convert), older(got)


def older(got):
    return got[-1]["id"] if got else None


def thread(s, key, cursor):
    top, around = call(s, f"statuses/{key}"), call(s, f"statuses/{key}/context")
    items = [*around.get("ancestors", []), top, *around.get("descendants", [])]
    names = {i["id"]: i["account"]["acct"] for i in items}
    posts = safely(items, lambda i: convert(i, names))
    for p in posts:
        p["conv"] = key
    return posts, None


def account(s, user):
    try:
        return call(s, "accounts/lookup", {"acct": user})
    except Trouble as e:
        if e.code != 404:
            raise
    # Сервер ещё не знает этого человека: просим его найти
    found = call(s, "search", {"q": user, "type": "accounts", "resolve": "true", "limit": 5}, version=2).get("accounts") or []
    same = [a for a in found if a["acct"].lower() == user.lower()]
    if not same:
        raise Trouble("failed", "Такого человека нет", code=404)
    return same[0]


def follows(s, user):
    """Следующую страницу Mastodon называет только в заголовке ответа."""
    who, out, after = account(s, user)["id"], [], None
    for _ in range(25):  # до двух тысяч человек
        url = f"{s['server']}/api/v1/accounts/{who}/following?limit=80" + (f"&max_id={after}" if after else "")
        _, head, raw = ask(url, token=s["token"], headers={"Accept": "application/json"})
        out += safely(json.loads(raw), lambda a: convert_person(a, {"following": True}))
        more = re.search(r'[?&]max_id=(\d+)[^>]*>;\s*rel="next"', head.get("Link") or "")
        if not more:
            break
        after = more[1]
    return out


def person(s, user, tab, cursor):
    if tab == "following":
        return follows(s, user), [], None
    who = account(s, user)
    people, posts = [], []
    if not cursor:
        known = call(s, "accounts/relationships", {"id[]": who["id"]})
        people = [convert_person(who, known[0] if known else {})]
        if not tab:
            posts = safely(call(s, f"accounts/{who['id']}/statuses", {"pinned": "true"}), convert)
            for p in posts:
                p["pinned"] = True
    kind = {"replies": {"exclude_reblogs": "true"}, "media": {"only_media": "true"}}.get(tab, {"exclude_replies": "true"})
    got = call(s, f"accounts/{who['id']}/statuses", {"limit": 40, "max_id": cursor, **kind})
    more = safely(got, convert)
    pinned = {p["id"] for p in posts}
    return people, posts + [p for p in more if p["id"] not in pinned and (tab != "replies" or p["is_reply"])], older(got)


def find(s, kind, text, cursor):
    start = int(cursor or 0)
    got = call(s, "search", {"q": text, "type": "accounts" if kind == "u" else "statuses", "limit": 20, "offset": start or None,
                             "resolve": "true" if kind == "u" and not start else None}, version=2)
    people, posts = got.get("accounts") or [], got.get("statuses") or []
    if kind != "u" and text.startswith("#") and not posts:  # поиск по словам есть не на каждом сервере, а метки есть всегда
        posts = call(s, f"timelines/tag/{text[1:]}", {"limit": 40}) if re.fullmatch(r"#\w+", text) and not start else []
    return safely(people, convert_person), safely(posts, convert), str(start + 20) if len(people) + len(posts) >= 20 else None


KINDS = {"favourite": "like", "reblog": "repost", "follow": "follow", "mention": "reply", "status": "reply", "quote": "reply", "follow_request": "other"}


def notices(s, cursor):
    groups = {}
    for n in call(s, "notifications", {"limit": 60}):
        kind, who, about = KINDS.get(n.get("type")), n.get("account"), n.get("status")
        if not kind or not who or (kind in ("like", "repost", "reply") and not about):
            continue
        ts, post = when(n.get("created_at")), (safely([about], convert) or [None])[0] if about else None
        if kind == "reply" and not post:
            continue
        key = f"{kind}:{about['id'] if about else ts // 86400}"
        g = groups.setdefault(key, {"id": f"m:!{key}", "net": "m", "kind": kind, "text": "Просит разрешения читать вас" if kind == "other" else "", "detail": "", "ts": ts, "people": [], "post": post})
        if kind != "reply":
            g["people"].append({"id": f"m:@{who['acct']}", "name": shown_name(who), "avatar": web_url(who.get("avatar_static") or who.get("avatar"))})
    return list(groups.values()), None


# ---------- Действия ----------
def act(s, kind, target, on):
    if kind == "follow":
        path = f"accounts/{account(s, target)['id']}/{'follow' if on else 'unfollow'}"
    else:
        path = f"statuses/{target}/{'' if on else 'un'}{'favourite' if kind == 'like' else 'reblog'}"
    call(s, path, method="POST")


def send(s, text, reply_to):
    body = {"status": text}
    if reply_to:
        up = call(s, f"statuses/{reply_to}")
        name = up["account"]["acct"]
        # Без имени в тексте человек не узнает об ответе
        if name != s["user"] and not re.search(rf"@{re.escape(name)}(?![\w@])", text, re.I):
            body["status"] = f"@{name} {text}"
        body["in_reply_to_id"] = reply_to
        if up.get("visibility") in ("unlisted", "private", "direct"):
            body["visibility"] = up["visibility"]  # ответ не должен быть заметнее самого разговора
        if up.get("spoiler_text"):
            body["spoiler_text"] = up["spoiler_text"]
    call(s, "statuses", body=body, extra={"Idempotency-Key": str(uuid.uuid4())})


# ---------- Разбор ----------
def shown_name(a):
    name = a.get("display_name") or ""
    for e in a.get("emojis") or []:  # свои значки серверов в имени не показываем
        name = name.replace(f":{e['shortcode']}:", "")
    return name.strip() or a["username"]


def convert(st, names=None, quote=True):
    outer, st = st, st.get("reblog") or st
    who = st["account"]
    spoiler = st.get("spoiler_text") or ""
    text = plain(st.get("content"), {m["url"]: f"@{m['acct']}" for m in st.get("mentions") or []})[0]
    media, extra = [], None
    for a in st.get("media_attachments") or []:
        m = convert_media(a)
        if m:
            media.append(m)
        elif web_url(a.get("remote_url") or a.get("url")):
            url = web_url(a.get("remote_url") or a.get("url"))
            extra = {"url": url, "host": host(url), "title": a.get("description") or ("Аудио" if a["type"] == "audio" else "Вложение"), "image": ""}
    card = st.get("card") or {}
    url = clean_link(card.get("url"))
    link = {"url": url, "host": host(url), "title": card.get("title") or "", "image": web_url(card.get("image"))} if url and not media else extra
    poll = [{"label": o["title"], "count": o.get("votes_count") or 0} for o in dig(st, "poll", "options") or []] or None
    quoted = dig(st, "quote", "quoted_status") if quote else None
    to = (names or {}).get(st.get("in_reply_to_id")) or next((m["acct"] for m in st.get("mentions") or [] if m["id"] == st.get("in_reply_to_account_id")), "")
    return new_post("m", st["id"], url=web_url(st.get("url") or st.get("uri")), name=shown_name(who), user=who["acct"], avatar=web_url(who.get("avatar_static") or who.get("avatar")),
        ts=when(st["created_at"]), at=when(outer["created_at"]) if outer is not st else 0, by=shown_name(outer["account"]) if outer is not st else "", text=text,
        likes=st.get("favourites_count") or 0, reposts=st.get("reblogs_count") or 0, replies=st.get("replies_count") or 0, liked=bool(st.get("favourited")),
        reposted=bool(st.get("reblogged")), lang=(st.get("language") or "")[:2], media=media, link=link, poll=poll, quote=as_quote(convert(quoted, quote=False)) if quoted else None,
        is_reply=bool(st.get("in_reply_to_id")), up=f"m:{st['in_reply_to_id']}" if st.get("in_reply_to_id") else "", reply_to=answered(to, who["acct"]), veil=spoiler or ("Автор отметил снимки как деликатные" if st.get("sensitive") and media else ""), veil_all=bool(spoiler))


def convert_media(a):
    size = dig(a, "meta", "original") or {}
    m = {"url": web_url(a.get("url") or a.get("remote_url")), "poster": "", "w": size.get("width") or 0, "h": size.get("height") or 0, "alt": a.get("description") or ""}
    small = web_url(a.get("preview_url"))
    if not m["url"] or a["type"] not in ("image", "video", "gifv"):
        return None
    if a["type"] == "image":
        return {**m, "type": "photo", **({"thumb": small} if small else {})}
    return {**m, "type": "gif" if a["type"] == "gifv" else "video", "poster": small, "sec": round(size.get("duration") or 0)}


def convert_person(a, mine=None):
    mine = mine or {}
    sites = [re.search(r'href="(https?://[^"]+)"', f.get("value") or "") for f in a.get("fields") or []]
    return new_person("m", a["acct"], url=web_url(a.get("url")), name=shown_name(a), avatar=web_url(a.get("avatar_static") or a.get("avatar")),
        banner="" if "missing.png" in (a.get("header") or "") else web_url(a.get("header")), about=plain(a.get("note"))[0], followers=a.get("followers_count"),
        follows=a.get("following_count"), posts=a.get("statuses_count"), following=bool(mine.get("following") or mine.get("requested")), follows_you=bool(mine.get("followed_by")),
        closed=bool(a.get("locked")), joined=when(a.get("created_at")), site=next((m[1] for m in sites if m), ""))
