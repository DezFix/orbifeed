"""Instagram: описание сети и разбор ответов, которые получает её страница. Посты устроены почти как в Threads, медиа совсем так же."""
import re

from .base import clean_link, dig, documents, new_person, new_post, safely, walk, web_url
from .threads import convert_media

# Многие авторы прячут теги под строками из одних точек
DOTS = re.compile(r"\n[\s.·•_*\-\u2800\u200b\u2063]*\n")

CONFIG = {
    "id": "i", "name": "Instagram", "limit": 2200, "color": "#b4431a", "dark": "#f5a97d",
    "home": "https://www.instagram.com/",
    "login": "https://www.instagram.com/accounts/login/",
    "login_cookie": "sessionid",
    "sites": ["https://www.instagram.com"],
    "origins": ["https://www.instagram.com"],
    # reels — отдельная лента роликов, в общую она не попадает
    "feeds": {"subs": "https://www.instagram.com/?variant=following", "me": "https://www.instagram.com/?variant=home", "reels": "https://www.instagram.com/reels/"},
    # Новые посты здесь начинаются с фото, поэтому из приложения их не пишем. Репостов в привычном виде тоже нет
    "can": ["like", "follow", "reply", "search", "notices"],
    "notices": "https://www.instagram.com/accounts/activity/",
    "publish": "https://www.instagram.com/",
    "reply": "{url}comments/",
    "thread": "{url}comments/",  # на телефонной странице поста комментариев нет, они на соседней
    "profile": "https://www.instagram.com/{user}/",
    "tabs": [{"id": "", "name": "Посты", "path": "", "flag": ""}, {"id": "media", "name": "Сетка", "path": "", "flag": ""},
             {"id": "following", "name": "Подписки", "path": "following/", "flag": "own"}],
    "search": {"p": "https://www.instagram.com/explore/search/keyword/?q={text}", "u": "https://www.instagram.com/explore/search/keyword/?q={text}"},
    "post_link": r"^/(?!share/)(?:[\w.]+/)?(?:p|reels?|tv)/(?!(?:audio|effect|app|series)/)([\w-]+)",
    "person_link": r"^/(?!(?:explore|reels?|direct|accounts|stories|about|p|tv|share|legal|developer|web|challenge|emails|session|ar|ads|api)/?$)([\w.]{1,30})/?$",
    "names": r"@[\w.]*\w",
    "short_codes": True,
    "capture": r"/graphql|/api/v1/(feed|clips|fbsearch|users/web_profile_info|media/\d+/(comments|info)|friendships/\d+/following)",
    "exact": False,
    # Чем Instagram отказывает аккаунту: словом в ответе с ошибкой или страницей проверки
    "stops": {"feedback_required": "limited", "challenge_required": "locked", "checkpoint_required": "locked"},
    "walls": {"/challenge/": "locked", "/accounts/suspended": "suspended", "/accounts/login": "locked"},
    "marker": ["taken_at", "follower_count", "comment_like_count", "big_list", "should_limit_list_of_followers"],
    "prepare_js": "",
    "me_cookie": "", "me_url": "", "me_answer": "",
    # Страница сама хранит в коде, кто вошёл. Если этого нет, ищем в меню ссылку на свой профиль: она подписана его именем
    "me_js": """function() {
      const find = (n) => {
        if (!n || typeof n !== 'object') return '';
        if (Array.isArray(n) && n[0] === 'PolarisViewer') return n[2]?.data?.username || '';
        for (const k in n) { const got = find(n[k]); if (got) return got; }
        return '';
      };
      for (const s of document.querySelectorAll('script[type="application/json"]')) if (s.textContent.includes('"PolarisViewer"')) { const got = find(JSON.parse(s.textContent)); if (got) return got; }
      const own = [...document.querySelectorAll('a[href^="/"]')].filter((a) => !a.closest('article, main, [role="dialog"]')).find((a) => {
        const name = (a.getAttribute('href').match(/^\\/([\\w.]+)\\/$/) || [])[1];
        return name && (a.querySelector('img')?.alt || '').includes(name);
      });
      return own ? own.getAttribute('href').replaceAll('/', '') : '';
    }""",
    "media_hosts": [".cdninstagram.com", ".fbcdn.net"],
    "own_notices": False,
    "acts": {
        # Раскрыть ответы на комментарий. Чей это список, видно по ссылкам: в них номер комментария
        "replies": """function(id) {
          const show = /^(view|see|show|посмотреть|смотреть|показать|ещё|переглянути|показати|дивитися)/i, about = /repl|ответ|відповід/i;
          const first = (el) => (el.querySelector('a[href*="/c/"]')?.getAttribute('href').match(/\\/c\\/(\\d+)/) || [])[1];
          const owner = (b) => {
            let list = b.closest('ul');
            for (let i = 0; list && i < 2; i++, list = list.parentElement?.closest('ul')) { const got = first(list); if (got) return got; }
            return '';
          };
          const button = [...document.querySelectorAll('button, [role="button"]')].filter((b) => show.test(b.textContent.trim()) && about.test(b.textContent))
            .find((b) => { const who = owner(b); return who === id || (!who && location.pathname.includes(`/c/${id}/`)); });
          if (!button) return 'wait';
          button.click();
          return 'done';
        }""",
        # Сердечко поста крупнее, чем у комментариев
        "like": """function(key, on) {
          const off = ['Like', 'Нравится', 'Подобається'], yes = ['Unlike', 'Не нравится', 'Не подобається'];
          const find = (names) => [...document.querySelectorAll('svg[aria-label]')].find((s) => names.includes(s.getAttribute('aria-label')) && Number(s.getAttribute('height')) >= 20);
          if (!/\\/(p|reel|reels|tv)\\//.test(location.pathname)) return 'wait';
          if (find(on ? yes : off)) return 'done';
          const icon = find(on ? off : yes);
          if (icon && !window.__clicked) { window.__clicked = 1; icon.closest('[role="button"], button')?.click(); }
          return 'wait';
        }""",
        "repost": "function() { return 'wait'; }",
        "follow": """function(user, on) {
          const off = ['Follow', 'Follow back', 'Follow Back', 'Подписаться', 'Подписаться в ответ', 'Стежити', 'Стежити у відповідь'];
          const yes = ['Following', 'Requested', 'Подписки', 'Запрос отправлен', 'Відстежується', 'Запит надіслано'];
          const sure = ['Unfollow', 'Отменить подписку', 'Не стежити'];
          const find = (names, where = document) => [...where.querySelectorAll('[role="button"], button')].find((b) => names.includes(b.textContent.trim()));
          const now = find([...off, ...yes], document.querySelector('header') || document);
          if (!now || location.pathname.replaceAll('/', '').toLowerCase() !== user.toLowerCase()) return 'wait';
          if (window.__clicked === 1 && !on) { const b = find(sure); if (b) { window.__clicked = 2; b.click(); return 'wait'; } }
          if (yes.includes(now.textContent.trim()) === on) return 'done';
          if (!window.__clicked) { window.__clicked = 1; now.click(); }
          return 'wait';
        }""",
        "send": """function(text, reply) {
          const post = ['Post', 'Опубликовать', 'Опублікувати'];
          const box = document.querySelector('form textarea, textarea');
          if (!reply || !/\\/(p|reel|tv)\\//.test(location.pathname) || !box) return 'wait';
          if (window.__clicked) return box.value.trim() ? 'wait' : 'done';
          if (!box.value.trim()) {
            if (!window.__typed) { window.__typed = 1; box.focus(); document.execCommand('insertText', false, text); }
            return 'wait';
          }
          const scope = box.closest('form') || document;
          const button = [...scope.querySelectorAll('[role="button"], button')].find((b) => post.includes(b.textContent.trim())) || scope.querySelector('button[type="submit"]');
          if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return 'wait';
          window.__clicked = 1; button.click();
          return 'wait';
        }""",
    },
}


def feed_of(url, page, asked):
    path, _, query = page.partition("?")
    if path.startswith("https://www.instagram.com/reels/"):
        return "reels"
    return "subs" if "variant=following" in query else "me" if "variant=home" in query else asked


def medias(node, extra=False):
    """Посты по порядку вместе с отметкой, что Instagram подмешал их сам. Рекламу пропускаем, внутрь поста не заходим."""
    if isinstance(node, dict):
        if node.get("ad"):
            return
        if "taken_at" in node and "code" in node:
            yield node, extra
            return
        for key, child in node.items():
            yield from medias(child, extra or key == "explore_story")
    elif isinstance(node, list):
        for child in node:
            yield from medias(child, extra)


def remarks(node, up=""):
    """Комментарии, за каждым сразу ответы на него. _up — на чей комментарий это ответ."""
    if isinstance(node, dict):
        if "comment_like_count" in node and "text" in node:
            yield {**node, "_up": node.get("parent_comment_id") or up}
            up = up or node.get("pk")
        node = list(node.values())
    if isinstance(node, list):
        for child in node:
            yield from remarks(child, up)


def placed(url, posts):
    """Ответы на комментарий приходят отдельно, и чей он, сказано в адресе."""
    above = re.search(r"/comments/(\d+)/child_comments", url)
    for p in posts if above else []:
        if p.get("flat") and p["id"] != f"i:c{above[1]}":
            p["up"] = f"i:c{above[1]}"


def parse(text, every=False):
    """every: страница поста, там нужны и комментарии."""
    docs = documents(text)
    found = safely([m for doc in docs for m in medias(doc)], lambda m: convert(*m))
    return found + safely([c for doc in docs for c in remarks(doc)], convert_remark) if every else found


def me(text):
    return ""  # имя приходит со страницы, а не ответом


def notices(text):
    return []  # уведомления открываются на странице сети


def people(text, listed=False):
    docs = documents(text)
    found = [u for doc in docs for u in walk(doc, "follower_count")]
    if listed:
        found += [u for doc in docs for w in walk(doc, "users") if isinstance(w["users"], list) for u in w["users"]]
    return safely(found, lambda u: convert_person(u, listed))


def convert_person(u, listed=False):
    if not u.get("username") or ("biography" not in u and not listed):
        return None
    ties = u.get("friendship_status") or {}
    return new_person(
        "i", u["username"], url=f"https://www.instagram.com/{u['username']}/", name=u.get("full_name") or u["username"],
        avatar=web_url(dig(u, "hd_profile_pic_url_info", "url") or u.get("profile_pic_url")), about=u.get("biography") or "",
        followers=u.get("follower_count"), follows=u.get("following_count"), posts=u.get("media_count"),
        following=bool(ties.get("following")), follows_you=bool(ties.get("followed_by")), closed=bool(u.get("is_private")),
        verified=bool(u.get("is_verified")), site=clean_link(dig(u, "bio_links", 0, "url") or u.get("external_url")))


def convert(post, extra=False):
    if post.get("ad_id") or post.get("injected") or post.get("product_type") in ("ad", "story"):
        return None
    person = post["user"]
    key, user = str(post.get("pk") or post["id"]).split("_")[0], person["username"]
    return new_post(
        "i", key, url=f"https://www.instagram.com/p/{post['code']}/", name=person.get("full_name") or user, user=user,
        avatar=web_url(person.get("profile_pic_url")), ts=int(post["taken_at"] or 0), text=DOTS.sub("\n\n", dig(post, "caption", "text") or "").replace("\u2063", "").strip(),
        likes=max(0, post.get("like_count") or 0), replies=post.get("comment_count") or 0, liked=bool(post.get("has_liked")),
        media=[m for m in map(convert_media, post.get("carousel_media") or [post]) if m],
        pinned=str(person.get("pk") or "-") in [str(i) for i in post.get("timeline_pinned_user_ids") or []],
        music=" — ".join(filter(None, (dig(post, "clips_metadata", "music_info", "music_asset_info", k) for k in ("title", "display_artist")))),
        rec=extra or dig(person, "friendship_status", "following") is False)  # rec — автор не из подписок


def convert_remark(c):
    """У комментария нет своей страницы в приложении (flat): его читают под постом."""
    user = c["user"]["username"]
    return new_post("i", f"c{c['pk']}", name=c["user"].get("full_name") or user, user=user, avatar=web_url(c["user"].get("profile_pic_url")), ts=int(c.get("created_at") or 0),
                    text=(c["text"] or "").strip(), likes=c.get("comment_like_count") or 0, is_reply=True, flat=True,
                    replies=c.get("child_comment_count") or 0, up=f"i:c{c['_up']}" if c.get("_up") else "")
