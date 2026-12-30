"""Общее для всех сетей: поиск в JSON, чистка ссылок, пустой пост."""
import json
from urllib.parse import parse_qs, parse_qsl, urlencode, urlsplit, urlunsplit

TRACKING = {"fbclid", "gclid", "yclid", "igshid", "igsh", "mc_eid", "mc_cid", "ref_src", "ref_url", "xmt", "twclid", "dclid", "msclkid", "_openstat"}


def documents(text):
    """Ответ может быть одним JSON или несколькими строками JSON."""
    text = text.removeprefix("for (;;);").strip()
    try:
        return [json.loads(text)]
    except ValueError:
        pass
    docs = []
    for line in text.splitlines():
        try:
            docs.append(json.loads(line))
        except ValueError:
            continue
    return docs


def walk(node, key):
    """Все словари, где есть key, по порядку. Внутрь найденного не заходим."""
    if isinstance(node, dict):
        if key in node:
            yield node
            return
        node = node.values()
    if isinstance(node, (list, type({}.values()))):
        for child in node:
            yield from walk(child, key)


def dig(node, *path):
    for step in path:
        if isinstance(node, dict):
            node = node.get(step)
        elif isinstance(node, list) and isinstance(step, int) and len(node) > step:
            node = node[step]
        else:
            return None
    return node


def web_url(url):
    """Только http(s): остальное из чужих данных не пропускаем."""
    return url if isinstance(url, str) and url.startswith(("https://", "http://")) else ""


def clean_link(url):
    url = web_url(url)
    if not url:
        return ""
    try:
        parts = urlsplit(url)
        if parts.hostname in ("l.threads.com", "l.threads.net", "l.instagram.com", "l.facebook.com"):
            target = parse_qs(parts.query).get("u", [""])[0]
            return clean_link(target)
        query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
                 if k.lower() not in TRACKING and not k.lower().startswith("utm_")]
    except ValueError:
        return ""
    if len(query) == len(parse_qsl(parts.query, keep_blank_values=True)):
        return url
    return urlunsplit(parts._replace(query=urlencode(query)))


def host(url):
    try:
        return (urlsplit(url).hostname or "").removeprefix("www.")
    except ValueError:
        return ""


def new_post(net, key, **fields):
    post = {"id": f"{net}:{key}", "key": str(key), "net": net, "url": "", "name": "", "user": "", "avatar": "", "ts": 0, "at": 0,
            "text": "", "likes": 0, "reposts": 0, "replies": 0, "liked": False, "reposted": False, "by": "",
            "lang": "", "media": [], "link": None, "poll": None, "quote": None, "is_reply": False, "reply_to": "", "pinned": False, "conv": ""}
    post.update(fields)
    return post


def new_person(net, user, **fields):
    person = {"id": f"{net}:@{user}", "net": net, "user": user, "url": "", "name": user, "avatar": "", "banner": "", "about": "",
              "followers": 0, "follows": None, "following": False, "follows_you": False, "closed": False,
              "verified": False, "posts": None, "place": "", "site": "", "joined": 0, "pinned": [], "highlights": False}
    person.update(fields)
    return person


def answered(to, user):
    """Кому это ответ. Продолжение собственного поста ответом не считаем."""
    return to if to and to.lower() != user.lower() else ""


def as_quote(post):
    return {k: post[k] for k in ("id", "net", "name", "user", "text", "url", "media", "lang")}


def safely(items, convert):
    """Один непонятный пост не должен ломать всю ленту."""
    out = []
    for item in items:
        try:
            post = convert(item)
        except (AttributeError, KeyError, TypeError, ValueError, IndexError):
            continue
        if post:
            out.append(post)
    return out
