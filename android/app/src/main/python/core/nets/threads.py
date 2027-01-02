"""Threads: описание сети и разбор ответов, которые получает её страница."""
from .base import answered, as_quote, clean_link, dig, documents, host, new_person, new_post, safely, walk, web_url

CONFIG = {
    "id": "t", "name": "Threads", "limit": 500, "color": "#b8246a", "dark": "#f58bb9",
    "home": "https://www.threads.com/",
    "login": "https://www.threads.com/login",
    "login_cookie": "sessionid",
    "sites": ["https://www.threads.com", "https://threads.com", "https://www.threads.net", "https://www.instagram.com"],
    "origins": ["https://www.threads.com", "https://www.threads.net"],
    "feeds": {"subs": "https://www.threads.com/following", "me": "https://www.threads.com/for_you"},
    "can": ["like", "repost", "follow", "send", "reply", "search", "notices"],
    "notices": "https://www.threads.com/activity",
    "publish": "https://www.threads.com/intent/post?text={text}",
    "reply": "",  # отвечаем на странице самого поста
    "thread": "", "walls": {},  # комментарии на странице поста, отказ виден по ответам
    "profile": "https://www.threads.com/@{user}",
    "tabs": [{"id": "", "name": "Посты", "path": "", "flag": ""}, {"id": "replies", "name": "Ответы", "path": "/replies", "flag": ""},
             {"id": "media", "name": "Медиа", "path": "/media", "flag": ""}, {"id": "reposts", "name": "Репосты", "path": "/reposts", "flag": ""}],
    "search": {"p": "https://www.threads.com/search?q={text}&serp_type=default", "u": "https://www.threads.com/search?q={text}&serp_type=default"},
    "post_link": r"^/(?:@[^/]+/post|t)/([\w-]+)",
    "person_link": r"^/@([\w.]+)/?$",
    "names": r"@[\w.]*\w",  # как выглядит имя в тексте
    "short_codes": True,  # в адресе поста не номер, а его короткая запись
    "capture": "/graphql",
    "exact": False,
    "stops": {},
    "marker": ["thread_items", "direct_reply", "follower_count", "sender_users"],
    "prepare_js": "",
    # Имя вошедшего человека: ссылка на свой профиль в меню страницы. Это значок без фотографии и вне постов
    "me_cookie": "", "me_url": "", "me_answer": "",
    "me_js": """function() {
      const links = [...document.querySelectorAll('a[href^="/@"]')].filter((a) => !a.closest('[data-pressable-container]') && a.querySelector('svg') && !a.querySelector('img') && /^\\/@[\\w.]+\\/?$/.test(a.getAttribute('href')));
      const own = links.find((a) => ['profile', 'профиль', 'профіль'].includes((a.querySelector('svg').getAttribute('aria-label') || '').toLowerCase())) || (links.length === 1 ? links[0] : null);
      return own ? own.getAttribute('href').replace(/[/@]/g, '') : '';
    }""",
    "media_hosts": [".cdninstagram.com", ".fbcdn.net"],  # видео отсюда играет только через ядро (media.py)
    "own_notices": True,
    # Кнопки Threads различаются только подписями, поэтому здесь подписи на трёх языках
    "acts": {
        "like": """function(key, on) {
          const labels = { off: ['Like', 'Нравится', 'Поставить "Нравится"', 'Подобається', 'Вподобати'],
                           on: ['Unlike', 'Не нравится', 'Больше не нравится', 'Не подобається', 'Скасувати вподобання'] };
          const code = location.pathname.split('/post/')[1]?.split('/')[0];
          const post = [...document.querySelectorAll('[data-pressable-container]')].find((a) => a.querySelector(`a[href*="/post/${code}"]`));
          if (!code || !post) return 'wait';
          const find = (names) => [...post.querySelectorAll('svg[aria-label]')].find((s) => names.includes(s.getAttribute('aria-label')));
          if (find(on ? labels.on : labels.off)) return 'done';
          const icon = find(on ? labels.off : labels.on);
          if (icon && !window.__clicked) { window.__clicked = 1; icon.closest('[role="button"], button')?.click(); }
          return 'wait';
        }""",
        "repost": """function(key, on) {
          const code = location.pathname.split('/post/')[1]?.split('/')[0];
          const post = [...document.querySelectorAll('[data-pressable-container]')].find((a) => a.querySelector(`a[href*="/post/${code}"]`));
          if (!code || !post) return 'wait';
          if (window.__clicked === 2) return document.querySelector('[role="menu"]') ? 'wait' : 'done';
          const names = on ? ['Repost', 'Сделать репост', 'Репост', 'Репостнути', 'Поширити'] : ['Remove', 'Remove repost', 'Удалить', 'Удалить репост', 'Вилучити', 'Видалити'];
          if (window.__clicked === 1) {
            const item = [...document.querySelectorAll('[role="menuitem"], [role="menu"] [role="button"]')].find((b) => names.includes(b.textContent.trim()));
            if (item) { window.__clicked = 2; item.click(); }
            return 'wait';
          }
          const icon = [...post.querySelectorAll('svg[aria-label]')].find((s) => ['Repost', 'Reposted', 'Репост', 'Сделать репост', 'Поширити', 'Репостнути'].includes(s.getAttribute('aria-label')));
          if (icon) { window.__clicked = 1; icon.closest('[role="button"], button')?.click(); }
          return 'wait';
        }""",
        "follow": """function(user, on) {
          const off = ['Follow', 'Follow back', 'Подписаться', 'Подписаться в ответ', 'Стежити', 'Підписатися', 'Стежити у відповідь'];
          const yes = ['Following', 'Requested', 'Подписки', 'Вы подписаны', 'Запрос отправлен', 'Відстежується', 'Ви стежите', 'Запит надіслано'];
          const sure = ['Unfollow', 'Отменить подписку', 'Не стежити', 'Скасувати підписку'];
          const find = (names) => [...document.querySelectorAll('[role="button"], button')].find((b) => names.includes(b.textContent.trim()));
          const now = find([...off, ...yes]);
          if (!now) return 'wait';
          if (window.__clicked === 1 && !on) { const b = find(sure); if (b) { window.__clicked = 2; b.click(); return 'wait'; } }
          if (yes.includes(now.textContent.trim()) === on) return 'done';
          if (!window.__clicked) { window.__clicked = 1; now.click(); }
          return 'wait';
        }""",
        "send": """function(text, reply) {
          const post = ['Post', 'Опубликовать', 'Опублікувати'];
          const box = [...document.querySelectorAll('[contenteditable="true"]')].at(-1);
          if (window.__clicked) return box && box.textContent.trim() ? 'wait' : 'done';
          if (!box) {
            if (reply && !window.__opened) {
              const code = location.pathname.split('/post/')[1]?.split('/')[0];
              const main = [...document.querySelectorAll('[data-pressable-container]')].find((a) => a.querySelector(`a[href*="/post/${code}"]`));
              const icon = main && [...main.querySelectorAll('svg[aria-label]')].find((s) => ['Reply', 'Ответ', 'Ответить', 'Відповісти', 'Відповідь', 'Comment'].includes(s.getAttribute('aria-label')));
              if (icon) { window.__opened = 1; icon.closest('[role="button"], button')?.click(); }
            }
            return 'wait';
          }
          if (!box.textContent.trim()) {
            if (!window.__typed) { window.__typed = 1; box.focus(); document.execCommand('insertText', false, text); }
            return 'wait';
          }
          const scope = box.closest('[role="dialog"]') || document;
          const button = [...scope.querySelectorAll('[role="button"], button')].filter((b) => post.includes(b.textContent.trim())).at(-1);
          if (!button || button.getAttribute('aria-disabled') === 'true') return 'wait';
          window.__clicked = 1; button.click();
          return 'wait';
        }""",
    },
}


def feed_of(url, page, asked):
    if "/following" in page:
        return "subs"
    return "me" if "/for_you" in page else asked


def parse(text, every=False):
    """every: все посты цепочки (нужно на странице поста), иначе только первый."""
    found = []
    for doc in documents(text):
        for t in walk(doc, "thread_items"):
            if isinstance(t["thread_items"], list):
                found += linked([dig(i, "post") for i in t["thread_items"]]) if every else [dig(t["thread_items"], 0, "post")]
        if every:  # сам пост на своей странице
            found += [m["media"] for m in walk(doc, "media") if isinstance(m["media"], dict) and "code" in m["media"]]
        found += [p for chain in views(doc, every) for p in (linked(chain) if every else chain[:1])]
    return safely(found, convert)


def linked(chain):
    """Каждый пост цепочки отвечает на предыдущий."""
    return [{**p, "_up": last["pk"]} if p and last and "pk" in last else p for last, p in zip([None, *chain], chain)]


def views(node, deep):
    """Цепочки в новой форме: posts.edges[].node. Так приходят комментарии, они лежат внутри поста (direct_replies). deep: брать и их."""
    answers = set() if deep else {id(t) for r in walk(node, "direct_replies") for t in walk(r["direct_replies"], "posts")}
    for t in walk(node, "posts"):
        edges = dig(t, "posts", "edges")
        if id(t) in answers or not isinstance(edges, list):
            continue
        chain = [dig(e, "node") for e in edges]
        yield chain
        if deep:
            yield from views(chain, deep)


def people(text, listed=False):
    found = [u for doc in documents(text) for u in walk(doc, "follower_count")]
    return safely(found, convert_person)


def convert_person(u):
    if not u.get("username") or "biography" not in u:
        return None
    ties = u.get("friendship_status") or {}
    return new_person(
        "t", u["username"], url=f"https://www.threads.com/@{u['username']}", name=u.get("full_name") or u["username"],
        avatar=web_url((u.get("hd_profile_pic_versions") or [{}])[-1].get("url") or u.get("profile_pic_url")), about=u.get("biography") or "",
        followers=u.get("follower_count") or 0, following=bool(ties.get("following")), follows_you=bool(ties.get("followed_by")),
        closed=bool(u.get("text_post_app_is_private")), verified=bool(u.get("is_verified")),
        site=clean_link(dig(u, "bio_links", 0, "url")))


def notices(text):
    found = [n for doc in documents(text) for n in walk(doc, "sender_users")]
    return safely(found, convert_notice)


def convert_notice(n):
    part = lambda key: (dig(n, key, "text") or "").strip()
    who = [dig(e, "node") or {} for e in dig(n, "sender_users", "edges") or []]
    name = f"{n.get('notif_name') or ''} {n.get('icon') or ''}".lower()
    kind = next((k for k in ("repost", "like", "follow", "reply") if k in name), "reply" if "mention" in name or "comment" in name else "other")
    media = n.get("ufi_media")
    ts = int(n.get("timestamp") or 0)
    return {"id": f"t:!{n.get('edge_id') or n.get('pk') or ts}", "net": "t", "kind": kind, "text": " ".join(filter(None, (part("title"), part("body")))),
            "detail": part("subtitle"), "ts": ts // 1000 if ts > 10 ** 11 else ts,
            "people": [{"id": f"t:@{p['username']}", "name": p.get("full_name") or p["username"], "avatar": web_url(p.get("profile_pic_url"))} for p in who if p.get("username")],
            "post": next(iter(safely([media], convert)), None) if media else None}


def convert(post, nested=False):
    if not post or post.get("ad_id") or post.get("is_ad"):
        return None
    info = post.get("text_post_app_info") or {}
    share = info.get("share_info") or {}
    person = post.get("user") or {}
    if share.get("reposted_post") and not nested:
        original = convert(share["reposted_post"], nested=True)
        if original:
            original["at"] = int(post.get("taken_at") or 0)
            original["by"] = person.get("full_name") or person.get("username") or ""
        return original

    key, code, user = post["pk"], post["code"], person["username"]
    media = [m for m in map(convert_media, post.get("carousel_media") or [post]) if m]
    gif = web_url(dig(info, "giphy_media_info", "images", "fixed_height", "url") or dig(post, "giphy_media_info", "images", "fixed_height", "url"))
    if gif:
        media.append({"type": "photo", "url": gif, "poster": "", "w": 0, "h": 0, "alt": "GIF"})
    quoted = None if nested else convert(share.get("quoted_post"), nested=True)
    return new_post(
        "t", key, url=f"https://www.threads.com/@{user}/post/{code}", name=person.get("full_name") or user, user=user,
        avatar=web_url(person.get("profile_pic_url")), ts=int(post.get("taken_at") or 0),
        text=(dig(post, "caption", "text") or "".join(f.get("plaintext") or "" for f in dig(info, "text_fragments", "fragments") or [])).strip(), likes=post.get("like_count") or 0,
        reposts=(info.get("repost_count") or 0) + (info.get("quote_count") or 0), replies=info.get("direct_reply_count") or 0,
        liked=bool(post.get("has_liked")), reposted=bool(share.get("is_reposted_by_viewer")), media=media,
        link=convert_link(info.get("link_preview_attachment")), quote=as_quote(quoted) if quoted else None,
        is_reply=bool(info.get("is_reply") or info.get("reply_to_author")), reply_to=answered(dig(info, "reply_to_author", "username"), user),
        up=f"t:{post['_up']}" if post.get("_up") else "", pinned=bool(dig(info, "pinned_post_info", "is_pinned_to_profile")))


def convert_media(m):
    picture = web_url(dig(m, "image_versions2", "candidates", 0, "url"))
    size = {"w": m.get("original_width") or 0, "h": m.get("original_height") or 0, "alt": m.get("accessibility_caption") or ""}
    video = web_url(dig(m, "video_versions", 0, "url"))
    if video:
        return {"type": "video", "url": video, "poster": picture, "sec": round(m.get("video_duration") or 0), **size}
    # Для ленты хватает картинки по ширине экрана, самую большую берёт только просмотр
    fit = [c for c in dig(m, "image_versions2", "candidates") or [] if (c.get("width") or 0) >= 700]
    thumb = web_url(min(fit, key=lambda c: c["width"]).get("url")) if fit else ""
    return {"type": "photo", "url": picture, "poster": "", **({"thumb": thumb} if thumb and thumb != picture else {}), **size} if picture else None


def convert_link(link):
    url = clean_link(dig(link, "url"))
    if not url:
        return None
    return {"url": url, "host": link.get("display_url") or host(url), "title": link.get("title") or "", "image": web_url(link.get("image_url"))}
