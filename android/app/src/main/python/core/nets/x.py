"""X: описание сети и разбор ответов, которые получает её страница."""
import html
from datetime import datetime

from .base import as_quote, clean_link, dig, documents, host, new_post, safely, walk, web_url

CONFIG = {
    "id": "x", "name": "X", "limit": 280, "color": "#1d5fb8", "dark": "#7db2f5",
    "home": "https://x.com/home",
    "login": "https://x.com/i/flow/login",
    "login_cookie": "auth_token",
    "sites": ["https://x.com", "https://twitter.com"],
    "origins": ["https://x.com"],
    "feeds": {"subs": "https://x.com/home", "me": "https://x.com/home"},
    "notices": "https://x.com/notifications",
    "publish": "https://x.com/intent/post?text={text}",
    "reply": "https://x.com/intent/post?in_reply_to={key}",
    # Какие ответы страницы читать
    "capture": "/graphql/[^/]+/(HomeTimeline|HomeLatestTimeline|TweetDetail)",
    "exact": True,
    "marker": "tweet_results",
    # Обе ленты живут на одной странице, во вкладках
    "prepare_js": """function(feed) {
      const tabs = document.querySelectorAll('[role="tablist"] [role="tab"]');
      const tab = tabs[feed === 'subs' ? 1 : 0];
      if (!tab) return 'wait';
      if (tab.getAttribute('aria-selected') === 'true') return 'done';
      // Не чаще раза в 3 секунды: странице нужно время переключиться
      if (!(Date.now() - window.__tabAt < 3000)) { window.__tabAt = Date.now(); tab.click(); }
      return 'wait';
    }""",
    "like_js": """function(key, on) {
      const post = [...document.querySelectorAll('article')].find((a) => a.querySelector(`a[href*="/status/${key}"]`));
      if (!post) return 'wait';
      if (post.querySelector(`[data-testid="${on ? 'unlike' : 'like'}"]`)) return 'done';
      const button = post.querySelector(`[data-testid="${on ? 'like' : 'unlike'}"]`);
      if (button && !window.__clicked) { window.__clicked = true; button.click(); }
      return 'wait';
    }""",
}


def feed_of(url, page, asked):
    if "HomeLatestTimeline" in url:
        return "subs"
    return "me" if "HomeTimeline" in url else asked


def parse(text):
    items = [i for doc in documents(text) for i in walk(doc, "tweet_results") if not i.get("promotedMetadata")]
    return safely(items, lambda i: convert(dig(i, "tweet_results", "result")))


def convert(tweet, nested=False):
    if not tweet:
        return None
    tweet = tweet.get("tweet", tweet)  # TweetWithVisibilityResults
    old = tweet.get("legacy")
    if not old:
        return None  # удалён или скрыт
    person = dig(tweet, "core", "user_results", "result") or {}
    name = dig(person, "core", "name") or dig(person, "legacy", "name") or ""
    user = dig(person, "core", "screen_name") or dig(person, "legacy", "screen_name") or ""

    original = dig(old, "retweeted_status_result", "result")
    if original and not nested:
        post = convert(original, nested=True)
        if post:
            post["by"] = name
        return post

    key = tweet.get("rest_id") or old["id_str"]
    media = [m for m in map(convert_media, dig(old, "extended_entities", "media") or dig(old, "entities", "media") or []) if m]
    note = dig(tweet, "note_tweet", "note_tweet_results", "result")
    body = dig(note, "text") or old.get("full_text", "")
    urls = (dig(note, "entity_set", "urls") if note else None) or dig(old, "entities", "urls") or []
    for m in dig(old, "entities", "media") or []:
        body = body.replace(m.get("url") or "\0", "")
    links = []
    for u in urls:
        full = clean_link(u.get("expanded_url"))
        quoted_link = old.get("quoted_status_id_str") and old["quoted_status_id_str"] in full
        body = body.replace(u.get("url") or "\0", "" if quoted_link else full)
        if full and not quoted_link:
            links.append(full)
    link, poll = convert_card(tweet, links)
    quoted = None if nested else convert(dig(tweet, "quoted_status_result", "result"), nested=True)
    return new_post(
        "x", key, url=f"https://x.com/{user or 'i'}/status/{key}", name=html.unescape(name), user=user,
        avatar=web_url(dig(person, "avatar", "image_url") or dig(person, "legacy", "profile_image_url_https")),
        ts=int(datetime.strptime(old["created_at"], "%a %b %d %H:%M:%S %z %Y").timestamp()),
        text=html.unescape(body).strip(), likes=old.get("favorite_count") or 0,
        reposts=(old.get("retweet_count") or 0) + (old.get("quote_count") or 0), replies=old.get("reply_count") or 0,
        liked=bool(old.get("favorited")), reposted=bool(old.get("retweeted")), media=media, link=link, poll=poll,
        quote=as_quote(quoted) if quoted else None, is_reply=bool(old.get("in_reply_to_status_id_str")),
        conv=old.get("conversation_id_str") or "")


def convert_media(m):
    picture = web_url(m.get("media_url_https"))
    size = {"w": dig(m, "original_info", "width") or 0, "h": dig(m, "original_info", "height") or 0,
            "alt": m.get("ext_alt_text") or ""}
    if m.get("type") == "photo":
        return {"type": "photo", "url": picture, "poster": "", **size} if picture else None
    files = [v for v in dig(m, "video_info", "variants") or [] if v.get("content_type") == "video/mp4" and web_url(v.get("url"))]
    if not files:
        return None
    files.sort(key=lambda v: v.get("bitrate") or 0)
    fit = [v for v in files if (v.get("bitrate") or 0) <= 2_500_000] or files[:1]
    return {"type": "gif" if m["type"] == "animated_gif" else "video", "url": fit[-1]["url"], "poster": picture, **size}


def convert_card(tweet, links):
    card = dig(tweet, "card", "legacy") or {}
    values = {}
    for v in card.get("binding_values") or []:
        value = v.get("value") or {}
        values[v.get("key")] = value.get("string_value") or dig(value, "image_value", "url")
    if (card.get("name") or "").startswith("poll"):
        options = [{"label": values[f"choice{i}_label"], "count": int(values.get(f"choice{i}_count") or 0)}
                   for i in range(1, 5) if values.get(f"choice{i}_label")]
        return None, options or None
    if not links:
        return None, None
    url = links[-1]
    return {"url": url, "host": values.get("vanity_url") or host(url), "title": html.unescape(values.get("title") or ""),
            "image": web_url(values.get("thumbnail_image_large") or values.get("thumbnail_image"))}, None
