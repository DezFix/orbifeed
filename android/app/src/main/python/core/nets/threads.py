"""Threads: описание сети и разбор ответов, которые получает её страница."""
from .base import as_quote, clean_link, dig, documents, host, new_post, safely, walk, web_url

CONFIG = {
    "id": "t", "name": "Threads", "limit": 500, "color": "#b8246a", "dark": "#f58bb9",
    "home": "https://www.threads.com/",
    "login": "https://www.threads.com/login",
    "login_cookie": "sessionid",
    "sites": ["https://www.threads.com", "https://threads.com", "https://www.threads.net", "https://www.instagram.com"],
    "origins": ["https://www.threads.com", "https://www.threads.net"],
    "feeds": {"subs": "https://www.threads.com/following", "me": "https://www.threads.com/for_you"},
    "notices": "https://www.threads.com/activity",
    "publish": "https://www.threads.com/intent/post?text={text}",
    "reply": "",  # отвечаем на странице самого поста
    "capture": "/graphql",
    "exact": False,
    "marker": "thread_items",
    "prepare_js": "",
    "like_js": """function(key, on) {
      const labels = { off: ['Like', 'Нравится', 'Поставить "Нравится"', 'Подобається', 'Вподобати'],
                       on: ['Unlike', 'Не нравится', 'Больше не нравится', 'Не подобається', 'Скасувати вподобання'] };
      const code = location.pathname.split('/post/')[1]?.split('/')[0];
      const post = [...document.querySelectorAll('[data-pressable-container]')].find((a) => a.querySelector(`a[href*="/post/${code}"]`));
      if (!code || !post) return 'wait';
      const find = (names) => [...post.querySelectorAll('svg[aria-label]')].find((s) => names.includes(s.getAttribute('aria-label')));
      if (find(on ? labels.on : labels.off)) return 'done';
      const icon = find(on ? labels.off : labels.on);
      if (icon && !window.__clicked) { window.__clicked = true; icon.closest('[role="button"], button')?.click(); }
      return 'wait';
    }""",
}


def feed_of(url, page, asked):
    if "/following" in page:
        return "subs"
    return "me" if "/for_you" in page else asked


def parse(text):
    threads = [t for doc in documents(text) for t in walk(doc, "thread_items")]
    return safely(threads, lambda t: convert(dig(t, "thread_items", 0, "post")))


def convert(post, nested=False):
    if not post or post.get("ad_id") or post.get("is_ad"):
        return None
    info = post.get("text_post_app_info") or {}
    share = info.get("share_info") or {}
    person = post.get("user") or {}
    if share.get("reposted_post") and not nested:
        original = convert(share["reposted_post"], nested=True)
        if original:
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
        text=(dig(post, "caption", "text") or "").strip(), likes=post.get("like_count") or 0,
        reposts=(info.get("repost_count") or 0) + (info.get("quote_count") or 0), replies=info.get("direct_reply_count") or 0,
        liked=bool(post.get("has_liked")), reposted=bool(share.get("is_reposted_by_viewer")), media=media,
        link=convert_link(info.get("link_preview_attachment")), quote=as_quote(quoted) if quoted else None,
        is_reply=bool(info.get("is_reply") or info.get("reply_to_author")))


def convert_media(m):
    picture = web_url(dig(m, "image_versions2", "candidates", 0, "url"))
    size = {"w": m.get("original_width") or 0, "h": m.get("original_height") or 0, "alt": m.get("accessibility_caption") or ""}
    video = web_url(dig(m, "video_versions", 0, "url"))
    if video:
        return {"type": "video", "url": video, "poster": picture, **size}
    return {"type": "photo", "url": picture, "poster": "", **size} if picture else None


def convert_link(link):
    url = clean_link(dig(link, "url"))
    if not url:
        return None
    return {"url": url, "host": link.get("display_url") or host(url), "title": link.get("title") or "", "image": web_url(link.get("image_url"))}
