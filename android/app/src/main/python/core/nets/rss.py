"""RSS и Atom: сайты, блоги, каналы. Входа нет, только чтение."""
import hashlib
import html
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from ..net_http import Trouble, ask
from .base import clean_link, host, new_person, new_post, plain, safely, when

CONFIG = {
    "id": "r", "name": "RSS", "limit": 0, "color": "#a34700", "dark": "#ffab66", "sites": [], "profile": "", "post_link": "(?!)", "person_link": "(?!)",
    "names": "(?!)", "short_codes": False, "own_notices": False, "media_hosts": [], "tabs": [{"id": "", "name": "Записи", "path": "", "flag": ""}],
    "feeds": ["subs"], "can": [], "login": "rss", "why": "",
}
WANT = {"Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.5, */*;q=0.1"}
LONG = 500


# ---------- Источники ----------
def add(s, address):
    address = str(address).strip()
    if not address:
        raise Trouble("failed", "Напишите адрес сайта")
    if "://" not in address:
        address = "https://" + address
    if not urlsplit(address).hostname:
        raise Trouble("failed", "Это не похоже на адрес сайта")
    url, _, raw = ask(address, headers=WANT, timeout=15)
    found = parse(raw, url)
    if not found:
        for link in links_in(raw, url):
            try:
                url, _, raw = ask(link, headers=WANT, timeout=15)
            except Trouble:
                continue
            found = parse(raw, url)
            if found:
                break
    if not found:
        raise Trouble("failed", "На этом сайте не нашлось RSS. Попробуйте точный адрес ленты")
    if any(x["url"] == url for x in s["sources"]):
        raise Trouble("failed", "Этот сайт уже добавлен")
    base = host(found["site"] or url) or "rss"
    user, n = base, 2
    while any(x["user"] == user for x in s["sources"]):
        user, n = f"{base}-{n}", n + 1
    source = {"url": url, "user": user, "title": found["title"] or base, "site": found["site"], "icon": found["icon"], "about": found["about"], "etag": "", "modified": "", "bad": False}
    s["sources"] = [*s["sources"], source]
    return source, posts_of(source, found)


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found = []

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        if tag == "link" and "alternate" in a.get("rel", "").lower() and re.search(r"(rss|atom)\+xml", a.get("type", "").lower()):
            self.found.append(a.get("href", ""))


def links_in(raw, url):
    p = Links()
    p.feed(raw[:600_000].decode(errors="replace"))
    # Лента комментариев обычно идёт второй и не нужна
    listed = [urljoin(url, x) for x in p.found if x and "comment" not in x.lower()]
    return list(dict.fromkeys([*listed, *(urljoin(url, x) for x in ("/feed", "/rss.xml", "/rss", "/atom.xml"))]))[:5]


# ---------- Чтение ----------
def feed(s, name, cursor):
    def load(source):
        extra = {k: v for k, v in (("If-None-Match", source["etag"]), ("If-Modified-Since", source["modified"])) if v}
        try:
            url, head, raw = ask(source["url"], headers={**WANT, **extra}, timeout=15)
            found = parse(raw, url)
            if not found:
                return True, None, []
            return False, {"etag": head.get("ETag") or "", "modified": head.get("Last-Modified") or ""}, posts_of(source, found)
        except Trouble as e:
            return e.code != 304, None, []

    sources = s["sources"]
    with ThreadPoolExecutor(6) as pool:
        got = list(pool.map(load, sources))
    fresh = {x["url"]: {"bad": bad, **(marks or {})} for x, (bad, marks, _) in zip(sources, got)}
    with s.lock:  # пока качали, человек мог добавить или убрать сайт
        s["sources"] = [{**x, **fresh.get(x["url"], {})} for x in s["sources"]]
        kept = {x["user"] for x in s["sources"]}
    if sources and all(bad for bad, _, _ in got):
        raise Trouble("failed")
    return [p for _, _, posts in got for p in posts if p["user"] in kept], None


def person(s, user, tab, cursor):
    source = next((x for x in s["sources"] if x["user"] == user), None)
    if not source:
        return [], [], None
    return [new_person("r", user, url=source["site"], name=source["title"], avatar=source["icon"], about=source["about"], followers=None, site=source["site"])], [], None


# ---------- Разбор ----------
def name(el):
    return el.tag.rsplit("}", 1)[-1].lower() if isinstance(el.tag, str) else ""


def child(el, *names):
    for n in names:
        for c in el:
            if name(c) == n:
                return c
    return None


def text_of(el, *names):
    c = child(el, *names)
    return "".join(c.itertext()).strip() if c is not None else ""


def tree(raw):
    raw = raw.lstrip(b"\xef\xbb\xbf \t\r\n")
    if b"<!ENTITY" in raw[:5000]:  # такие файлы могут раздуться при чтении
        return None
    try:
        return ET.fromstring(raw)
    except (ET.ParseError, ValueError, LookupError):
        pass
    # Частые ошибки сайтов: управляющие знаки и сущности из HTML
    code = re.search(rb'encoding=["\']([\w-]+)', raw[:200])
    try:
        text = raw.decode(code[1].decode() if code else "utf-8", errors="replace")
    except LookupError:
        text = raw.decode(errors="replace")
    text = re.sub(r"^<\?xml[^>]*\?>", "", re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text))
    text = re.sub(r"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)(\w+;)?", lambda m: html.escape(html.unescape(m[0])) if m[1] else "&amp;", text)
    try:
        return ET.fromstring(text)
    except (ET.ParseError, ValueError):
        return None


def parse(raw, url):
    """Лента или None, если это не она."""
    root = tree(raw) if b"<" in raw[:200] else None
    if root is None or name(root) not in ("rss", "rdf", "feed"):
        return None
    top = root if name(root) == "feed" else child(root, "channel")
    if top is None:
        return None
    items = [e for e in (root if name(root) == "rdf" else top) if name(e) in ("item", "entry")]
    icon = text_of(top, "icon", "logo")
    if child(top, "image") is not None:
        icon = text_of(child(top, "image"), "url") or child(top, "image").get("href") or icon
    site = link_of(top, url)
    return {"title": plain(text_of(top, "title"))[0][:80], "site": site, "icon": safe_picture(icon, url), "about": plain(text_of(top, "description", "subtitle"))[0][:300],
            "items": safely(items, lambda e: item(e, site or url))}


def link_of(el, base):
    for c in el:
        if name(c) == "link" and c.get("rel", "alternate") == "alternate":
            url = (c.get("href") or c.text or "").strip()
            if url:
                return clean_link(urljoin(base, url))
    return ""


def safe_picture(url, base):
    """Картинки по открытому соединению приложение не показывает, поэтому пробуем защищённое."""
    url = urljoin(base, url.strip()) if url else ""
    return re.sub(r"^http://", "https://", url) if url.startswith(("http://", "https://")) else ""


def item(e, base):
    title = plain(text_of(e, "title"))[0]
    body, pictures = plain(max((text_of(e, n) for n in ("description", "summary", "encoded", "content")), key=len))
    guid, url = text_of(e, "guid", "id"), link_of(e, base)
    if not url and guid.startswith(("http://", "https://")):
        url = clean_link(guid)
    for x in e.iter():
        kind, at = f"{x.get('type', '')} {x.get('medium', '')}", x.get("url") or ""
        if at and (name(x) == "thumbnail" or (name(x) in ("content", "enclosure") and "image" in kind)):
            pictures.insert(0, at)
    if not (title or body) or not (guid or url):
        return None
    body = re.sub(r"\s*(?:Читать (?:далее|дальше|полностью)|Подробнее|Read more|Continue reading)\W*$", "", body, flags=re.I)
    if title and body.startswith(title):
        body = body[len(title):].strip()
    if len(body) > LONG:
        body = body[:LONG].rsplit(" ", 1)[0].rstrip(".,;:") + "…"
    return {"id": hashlib.sha1((guid or url).encode()).hexdigest()[:14], "url": url, "text": "\n\n".join(filter(None, (title, body))),
            "ts": date(text_of(e, "pubdate", "published", "date", "updated")), "image": next((p for p in (safe_picture(p, url or base) for p in pictures) if p), "")}


def date(text):
    try:
        return int(parsedate_to_datetime(text).timestamp())
    except (TypeError, ValueError, IndexError, OverflowError):
        return when(text)


def posts_of(source, found):
    return [new_post("r", f"{source['user']}/{x['id']}", url=x["url"], name=source["title"], user=source["user"], avatar=source["icon"], ts=x["ts"], text=x["text"],
                     link={"url": x["url"], "host": host(x["url"]), "title": "Читать на сайте", "image": x["image"]} if x["url"] else None) for x in found["items"][:60]]
