"""X: описание сети и разбор ответов, которые получает её страница.

У X два сайта: прежний и новый (декабрь 2026). Новый зовёт запросы иначе и кладёт текст, время и счётчики рядом с legacy, а не внутрь.
Какой из них откроется, решает сам X, поэтому разбор понимает оба.
"""
import html
import re
from datetime import datetime

from .base import answered, as_quote, clean_link, dig, documents, host, new_person, new_post, safely, walk, web_url

CONFIG = {
    "id": "x", "name": "X", "limit": 280, "color": "#1d5fb8", "dark": "#7db2f5",
    "home": "https://x.com/home",
    "login": "https://x.com/i/flow/login",
    "login_cookie": "auth_token",
    "sites": ["https://x.com", "https://twitter.com"],
    "origins": ["https://x.com"],
    "feeds": {"subs": "https://x.com/home", "me": "https://x.com/home"},
    "can": ["like", "repost", "follow", "send", "reply", "search", "notices"],
    "notices": "https://x.com/notifications",
    "publish": "https://x.com/intent/post?text={text}",
    "reply": "https://x.com/intent/post?in_reply_to={key}&text={text}",
    "thread": "", "walls": {},  # комментарии на странице поста, отказ виден по ответам
    "profile": "https://x.com/{user}",
    # Вкладки на странице человека: конец адреса настоящей страницы. flag — показывать, только если это есть у человека
    "tabs": [{"id": "", "name": "Посты", "path": "", "flag": ""}, {"id": "replies", "name": "Ответы", "path": "/with_replies", "flag": ""},
             {"id": "highlights", "name": "Лучшее", "path": "/highlights", "flag": "highlights"}, {"id": "media", "name": "Медиа", "path": "/media", "flag": ""},
             {"id": "reposts", "name": "Репосты", "path": "/reposts", "flag": ""},
             {"id": "following", "name": "Подписки", "path": "/following", "flag": "own"}],  # own: только для раздела «Мой профиль»
    "search": {"p": "https://x.com/search?q={text}&f=top", "u": "https://x.com/search?q={text}&f=user"},
    # Адреса, которые приложение открывает у себя: пост и человек
    "post_link": r"^/[^/]+/status/(\d+)",
    "person_link": r"^/(?!(?:home|explore|search|notifications|messages|settings|i|intent|compose|hashtag|share|login|tos|privacy|jobs)(?:/|$))(\w{1,15})/?$",
    "names": r"@\w+",  # как выглядит имя в тексте
    "short_codes": False,
    # Какие ответы страницы читать
    "capture": r"/1\.1/account/settings\.json|/graphql/[^/]+/(viewerQuery|Viewer(?![A-Za-z])|Home\w*Timeline|TweetDetail|User\w*(Timeline|Tweets|Media)|UserByScreenName|\w*[Ff]ollowing\w*|NotificationsTimeline|Search(Timeline|ByRawQuery))",
    "exact": True,
    # Коды, которыми X отказывает самому аккаунту: слишком часто, нужна проверка, заблокирован
    "stops": {"88": "limited", "326": "locked", "64": "suspended"},
    "marker": ["tweet_results", "followers_count", "relationship_counts", "notification_icon", "screen_name"],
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
    "media_hosts": [],
    # Имя вошедшего человека: в куках лежит номер аккаунта, а страница с номером сама переходит на его профиль
    "me_js": "",
    # Ещё надёжнее: каждая страница X сама спрашивает, кто вошёл. viewerQuery — новый сайт, остальные — прежний
    "me_answer": r"/(viewerQuery|Viewer|account/settings\.json)$",
    "me_cookie": r'twid="?u(?:=|%3D)(\d+)',
    "me_url": "https://x.com/i/user/{id}",
    "own_notices": True,
    # Нажатия на настоящей странице сети. done — получилось, wait — страница ещё не готова.
    # window.__clicked запоминает нажатие, чтобы ничего не нажать и не отправить дважды.
    "acts": {
        "like": """function(key, on) {
          const post = [...document.querySelectorAll('article')].find((a) => a.querySelector(`a[href*="/status/${key}"]`));
          if (!post) return 'wait';
          if (post.querySelector(`[data-testid="${on ? 'unlike' : 'like'}"]`)) return 'done';
          const button = post.querySelector(`[data-testid="${on ? 'like' : 'unlike'}"]`);
          if (button && !window.__clicked) { window.__clicked = 1; button.click(); }
          return 'wait';
        }""",
        "repost": """function(key, on) {
          const post = [...document.querySelectorAll('article')].find((a) => a.querySelector(`a[href*="/status/${key}"]`));
          if (!post) return 'wait';
          if (post.querySelector(`[data-testid="${on ? 'unretweet' : 'retweet'}"]`)) return 'done';
          const button = post.querySelector(`[data-testid="${on ? 'retweet' : 'unretweet'}"]`);
          const sure = document.querySelector(`[data-testid="${on ? 'retweetConfirm' : 'unretweetConfirm'}"]`);
          if (sure && window.__clicked === 1) { window.__clicked = 2; sure.click(); }
          else if (button && !window.__clicked) { window.__clicked = 1; button.click(); }
          return 'wait';
        }""",
        "follow": """function(user, on) {
          const find = (end) => [...document.querySelectorAll(`[data-testid$="-${end}"]`)].find((b) =>
            (b.getAttribute('aria-label') || '').toLowerCase().split(/\\s+/).includes('@' + user.toLowerCase()));
          if (find(on ? 'unfollow' : 'follow') || (on && find('cancel'))) return 'done';
          const button = find(on ? 'follow' : 'unfollow');
          const sure = document.querySelector('[data-testid="confirmationSheetConfirm"]');
          if (!on && sure && window.__clicked === 1) { window.__clicked = 2; sure.click(); }
          else if (button && !window.__clicked) { window.__clicked = 1; button.click(); }
          return 'wait';
        }""",
        "send": """function(text, reply) {
          const box = document.querySelector('[data-testid="tweetTextarea_0"]');
          const button = document.querySelector('[data-testid="tweetButton"]');
          if (window.__clicked) return box ? 'wait' : 'done';
          if (!box || !button || !(box.value || box.textContent || '').trim()) return 'wait';
          if (button.disabled || button.getAttribute('aria-disabled') === 'true') return 'wait';
          window.__clicked = 1; button.click();
          return 'wait';
        }""",
    },
}


def feed_of(url, page, asked):
    if "HomeLatestTimeline" in url:
        return "subs"
    return "me" if "HomeTimeline" in url else ""  # остальные ответы к ленте не относятся


def is_ad(item):
    ad = item.get("promotedMetadata") or item.get("promoted_metadata")
    return bool(ad) and ad.get("disclosure_type") != "Earned"  # Earned: обычный пост, из которого когда-то сделали рекламу


def parse(text, every=False):
    items = [i for doc in documents(text) for i in walk(doc, "tweet_results") if not is_ad(i)]
    return safely(items, lambda i: convert(dig(i, "tweet_results", "result")))


def me(text):
    """Имя вошедшего человека из ответа «кто я» (me_answer)."""
    for doc in documents(text):
        for key in ("viewer", "viewer_v2"):
            u = dig(doc, "data", key, "user_results", "result") or {}
            name = dig(u, "core", "screen_name") or dig(u, "legacy", "screen_name")
            if name:
                return name
        if isinstance(doc, dict) and isinstance(doc.get("screen_name"), str):
            return doc["screen_name"]
    return ""


def people(text, listed=False):
    """Профиль с описанием и числом читателей. Годится и для страницы человека, и для поиска людей. listed: список подписок, в нём числа может не быть."""
    found = [dig(u, key, "result") for doc in documents(text) for key in ("user", "user_results", "user_result_by_screen_name") for u in walk(doc, key)]
    return safely([u for u in found if u], lambda u: convert_person(u, listed))


def convert_person(u, listed=False):
    old = u.get("legacy") or {}
    user = dig(u, "core", "screen_name") or old.get("screen_name")
    counts = u.get("relationship_counts") or {"followers": old.get("followers_count"), "following": old.get("friends_count")}
    if not user or (counts.get("followers") is None and not listed):
        return None
    about = dig(u, "profile_bio", "description") or old.get("description") or ""
    for link in dig(u, "profile_bio", "entities", "description", "urls") or dig(old, "entities", "description", "urls") or []:
        about = about.replace(link.get("url") or "\0", clean_link(link.get("expanded_url")))
    ties = u.get("relationship_perspectives") or old
    known = lambda *values: None if all(v is None for v in values) else any(values)  # None: в этом ответе об этом ни слова
    best = dig(u, "highlights_info", "highlighted_tweets")
    return new_person(
        "x", user, url=f"https://x.com/{user}", name=html.unescape(dig(u, "core", "name") or old.get("name") or user),
        avatar=web_url(dig(u, "avatar", "image_url") or old.get("profile_image_url_https")).replace("_normal.", "_400x400."),
        banner=big_banner(web_url(dig(u, "banner", "image_url") or old.get("profile_banner_url"))), about=html.unescape(about), followers=counts.get("followers"),
        follows=counts.get("following"), following=known(ties.get("following")), follows_you=known(ties.get("followed_by")),
        closed=known(dig(u, "privacy", "protected"), old.get("protected")),
        verified=known(u.get("is_blue_verified"), dig(u, "verification", "is_blue_verified"), dig(u, "verification", "verified"), old.get("verified")),
        posts=dig(u, "tweet_counts", "tweets") or old.get("statuses_count"), place=html.unescape(dig(u, "location", "location") or (old.get("location") if isinstance(old.get("location"), str) else "") or ""),
        site=clean_link(dig(u, "profile_bio", "entities", "url", "urls", 0, "expanded_url") or dig(old, "entities", "url", "urls", 0, "expanded_url")),
        joined=moment(u.get("core") or {}) or moment(old) or None,
        pinned=[f"x:{i}" for i in dig(u, "pinned_items", "tweet_ids_str") or old.get("pinned_tweet_ids_str") or []],
        highlights=known(best if best is None else int(best)))


def big_banner(url):
    return f"{url}/1500x500" if url.startswith("https://pbs.twimg.com/profile_banners/") and url.count("/") == 5 else url


def notices(text):
    """Уведомления: что случилось, кто это сделал и к какому посту относится."""
    found = [n for doc in documents(text) for n in walk(doc, "itemContent")]
    return safely(found, lambda n: convert_notice(n["itemContent"]))


def convert_notice(n):
    if n.get("tweet_results"):  # ответы и упоминания приходят обычными постами
        post = convert(dig(n, "tweet_results", "result"))
        return post and {"id": f"x:!{post['key']}", "net": "x", "kind": "reply", "text": "", "detail": "", "ts": post["ts"], "people": [], "post": post}
    if "notification_icon" not in n:
        return None
    kind = {"heart_icon": "like", "retweet_icon": "repost", "person_icon": "follow"}.get(n["notification_icon"], "other")
    who = []
    for ref in dig(n, "template", "from_users") or []:
        person = dig(ref, "user_results", "result") or {}
        user = dig(person, "core", "screen_name") or dig(person, "legacy", "screen_name")
        if user:
            who.append({"id": f"x:@{user}", "name": html.unescape(dig(person, "core", "name") or dig(person, "legacy", "name") or user),
                        "avatar": web_url(dig(person, "avatar", "image_url") or dig(person, "legacy", "profile_image_url_https"))})
    posts = safely(dig(n, "template", "target_objects") or [], lambda t: convert(dig(t, "tweet_results", "result")))
    return {"id": f"x:!{n['id']}", "net": "x", "kind": kind, "text": html.unescape(dig(n, "rich_message", "text") or ""), "detail": "",
            "ts": int(n["timestamp_ms"]) // 1000, "people": who, "post": posts[0] if posts else None}


def language(code):
    """und — X не определил язык, тогда его определит телефон. zxx и q* — в посте нет слов."""
    return "" if code == "und" else "none" if code == "zxx" or code.startswith("q") else code[:2]


def moment(node):
    if node.get("created_at_ms"):
        return int(node["created_at_ms"]) // 1000
    return int(datetime.strptime(node["created_at"], "%a %b %d %H:%M:%S %z %Y").timestamp()) if node.get("created_at") else 0


def convert(tweet, nested=False):
    if not tweet:
        return None
    tweet = tweet.get("tweet", tweet)  # TweetWithVisibilityResults
    old, details = tweet.get("legacy") or {}, tweet.get("details") or {}
    ts = moment(details) or moment(old)
    if not ts:
        return None  # удалён или скрыт
    counts, mine = tweet.get("counts") or old, tweet.get("perspective") or old
    person = dig(tweet, "core", "user_results", "result") or {}
    name = dig(person, "core", "name") or dig(person, "legacy", "name") or ""
    user = dig(person, "core", "screen_name") or dig(person, "legacy", "screen_name") or ""

    original = dig(old, "retweeted_status_result", "result") or dig(old, "retweeted_status_results", "result")
    if original and not nested:
        post = convert(original, nested=True)
        if post:
            post["by"] = name
            post["at"] = ts  # в ленте репост стоит там, где его сделали, а не по дате оригинала
        return post

    key = tweet.get("rest_id") or old["id_str"]
    media = [m for m in map(convert_media, tweet.get("media_entities2") or dig(old, "extended_entities", "media") or dig(old, "entities", "media") or []) if m]
    note = dig(tweet, "note_tweet", "note_tweet_results", "result")
    body = dig(note, "text") or details.get("full_text") or old.get("full_text") or ""
    urls = (dig(note, "entity_set", "urls") if note else None) or tweet.get("url_entities") or dig(old, "entities", "urls") or []
    for m in dig(old, "entities", "media") or []:
        body = body.replace(m.get("url") or "\0", "")
    quote = tweet.get("quoted_tweet_results") or tweet.get("quoted_status_result") or {}
    quote_id = old.get("quoted_status_id_str") or quote.get("rest_id")
    links = []
    for u in urls:
        full = clean_link(u.get("expanded_url"))
        quoted_link = quote_id and quote_id in full
        body = body.replace(u.get("url") or "\0", "" if quoted_link else full)
        if full and not quoted_link:
            links.append(full)
    if tweet.get("media_entities2"):
        body = re.sub(r"\s*https://t\.co/\w+\s*$", "", body)  # ссылка на собственное фото: новый сайт не говорит, какая именно
    above = old.get("in_reply_to_status_id_str") or dig(tweet, "reply_to_results", "rest_id") or dig(tweet, "reply_to_results", "result", "rest_id")
    link, poll = convert_card(tweet, links)
    quoted = None if nested else convert(quote.get("result"), nested=True)
    return new_post(
        "x", key, url=f"https://x.com/{user or 'i'}/status/{key}", name=html.unescape(name), user=user,
        avatar=web_url(dig(person, "avatar", "image_url") or dig(person, "legacy", "profile_image_url_https")),
        ts=ts,
        text=html.unescape(body).strip(), lang=language(old.get("lang") or ""), likes=counts.get("favorite_count") or 0,
        reposts=(counts.get("retweet_count") or 0) + (counts.get("quote_count") or 0), replies=counts.get("reply_count") or 0,
        liked=bool(mine.get("favorited")), reposted=bool(mine.get("retweeted")), media=media, link=link, poll=poll,
        quote=as_quote(quoted) if quoted else None, is_reply=bool(old.get("in_reply_to_status_id_str") or tweet.get("reply_to_results")),
        reply_to=answered(old.get("in_reply_to_screen_name") or dig(tweet, "reply_to_user_results", "result", "core", "screen_name"), user),
        conv=old.get("conversation_id_str") or "", up=f"x:{above}" if above else "")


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
    return {"type": "gif" if m["type"] == "animated_gif" else "video", "url": fit[-1]["url"], "poster": picture,
            "sec": round((dig(m, "video_info", "duration_millis") or 0) / 1000), **size}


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
