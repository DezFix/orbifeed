"""Проверка экранов на компьютере без Android: выдуманные посты и заглушка вместо оболочки."""
import json
import pathlib
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).parents[1]
sys.path[:0] = [str(ROOT / "android/app/src/main/python"), str(ROOT / "tests")]
from core import media, server  # noqa: E402
from core.nets import bluesky, mastodon  # noqa: E402
from samples import insta, insta_body, insta_comments, new_tweet, new_x_body, reply_views, t_body, thread, tweet, x_body  # noqa: E402

SHIM = """<script nonce="{{ nonce }}">window.calls = []; window.shimOn = {x: false, t: false, i: false};
window.Native = new Proxy({}, { get: (_, name) => (...a) => { calls.push([name, ...a]);
  const later = (n, d) => setTimeout(() => onNative(n, d), 200);
  if (name === 'logins') return JSON.stringify(shimOn);
  if (name === 'version') return '0.1.7';
  if (name === 'checkUpdate') later('update', { state: 'ready', version: '0.1.8', percent: 0, notes: ['Профили догружают старые посты', 'Окно с описанием новой версии'] });
  if (name === 'installUpdate') later('update', { state: 'loading', version: '0.1.8', percent: 40 });
  if (name === 'report') return 'Версия 0\\n12:00:00 X: попытка 1';
  if (name === 'login') { shimOn = { ...shimOn, [a[0]]: true }; later('logins', shimOn); setTimeout(() => onNative('me', { net: a[0], user: { x: 'marina_demo', t: 'marina.demo', i: 'marina.demo' }[a[0]] }), 400); }
  if (name === 'logout') { shimOn = { ...shimOn, [a[0]]: false }; later('logins', shimOn); }
  if (name === 'refresh' && a[0] === 'me') return void fetch('/fake/' + (window.fakeRound = (window.fakeRound || 2) + 1)).then(() => a[1].split(',').forEach((net) => { onNative('feed', { net, feed: 'me' }); onNative('status', { net, feed: 'me', state: 'done' }); }));
  if (name === 'refresh') a[1].split(',').forEach((net) => { later('feed', { net, feed: a[0] }); later('status', { net, feed: a[0], state: 'done' }); });
  if (name === 'auth') setTimeout(() => onNative('auth', { url: 'orbifeed://login?code=1' }), 500);
  if (name === 'canLock') return true;
  if (name === 'dark') return matchMedia('(prefers-color-scheme: dark)').matches;
  if (name === 'more') a[1].split(',').forEach((net) => later('moreDone', { what: a[0], net }));
  if (name === 'language') return '';
  if (name === 'linksOn') return !window.linksOff;
  if (name === 'findMe') setTimeout(() => onNative('found', { net: a[0], user: window.noName ? '' : 'marina_demo' }), 400);
  if (name === 'visit') later('threadDone', { post: a[0], ok: !a[0].includes('404') });
  if (name === 'replies') setTimeout(() => fetch('/fake/0').then(() => onNative('repliesDone', { comment: a[1], ok: !window.shimFail })), 900);
  if (name === 'act') later('acted', { kind: a[0], id: a[1], on: a[2], ok: !window.shimFail, clicked: false });
  if (name === 'send') later('acted', { kind: 'send', id: a[0], on: true, ok: !window.shimFail, clicked: true });
  if (name === 'save') later('savedFile', { ok: true });
} });</script>"""



def fake_open_nets(shots):
    """Bluesky и Mastodon без сети: вход принимает что угодно, ответы выдуманы. RSS настоящий."""
    from datetime import datetime, timezone
    from test_open_nets import status, view
    at = lambda minutes: datetime.fromtimestamp(time.time() - minutes * 60, timezone.utc).isoformat()
    embed = {"$type": "app.bsky.embed.images#view", "images": [{"fullsize": shots[1], "thumb": shots[1], "alt": "Кот", "aspectRatio": {"width": 960, "height": 640}}]}
    who = {"did": "did:plc:anna", "handle": "anna-more.bsky.social", "displayName": "Анна", "followersCount": 1200, "followsCount": 80, "postsCount": 300, "description": "Пишу о море"}
    sky = lambda page=0: [{"post": {**view(f"k{page}{i}", f"Пост {page}{i} из Bluesky для @boris-les.example #море", handle=who["handle"], at=at(page * 100 + i * 7 + 2), **more)}} for i, more in
                          enumerate([{}, {"embed": embed}, {"embed": embed, "labels": [{"val": "porn"}]}, {}, {}])]
    reply = lambda k, text: {"post": view(k, text, handle="boris-les.example", did="did:plc:b", at=at(0), record={"reply": {"root": {"uri": "x"}, "parent": {"uri": "at://did:plc:anna/app.bsky.feed.post/k00"}}})}
    routes = {"getTimeline": lambda q: {"feed": sky(int(q.get("cursor") or 0)), "cursor": str(int(q.get("cursor") or 0) + 1)}, "getAuthorFeed": lambda q: {"feed": sky()}, "getProfile": lambda q: who,
              "getPostThread": lambda q: {"thread": {**sky()[0], "replies": [reply("r1", "Красиво!"), reply("r2", "Где это?")]}}, "getPosts": lambda q: {"posts": [sky()[0]["post"]]},
              "getFollows": lambda q: {"follows": [{"did": f"d{i}", "handle": f"friend{i}.bsky.social", "displayName": f"Друг {i}"} for i in range(12)]}, "searchActors": lambda q: {"actors": [who]}, "searchPosts": lambda q: {"posts": [x["post"] for x in sky()]}, "createRecord": lambda q: {},
              "listNotifications": lambda q: {"notifications": [{"uri": "at://a/l/1", "reason": "like", "reasonSubject": "at://did:plc:anna/app.bsky.feed.post/k00", "indexedAt": at(3), "author": who}]}}
    routes["getFeed"] = routes["getTimeline"]
    bluesky.login = lambda data: {"pds": "", "did": "did:plc:me", "user": "me.bsky.social", "access": "", "refresh": ""}
    bluesky.logout = mastodon.logout = lambda s: None
    bluesky.call = lambda s, name, params=None, body=None: routes[name.rsplit(".", 1)[1]](params or {})
    toots = [{**status(900 + i, f"<p>Запись {i} из Mastodon, привет <a href='https://far.example/@kate'>@kate</a></p>", **more), "created_at": at(i * 9 + 4), "mentions": [{"id": "2", "acct": "kate@far.example", "url": "https://far.example/@kate"}]}
             for i, more in enumerate([{}, {"spoiler_text": "Спойлер к фильму"}, {}, {}])]
    bob = {**toots[0]["account"], "followers_count": 40, "following_count": 5, "statuses_count": 77, "note": "<p>Живу в лесу</p>", "fields": []}

    def masto(s, path, params=None, version=1, **more):
        if path.startswith("trends") or path == "timelines/home":
            return [] if (params or {}).get("max_id") or (params or {}).get("offset") else toots
        return {"accounts/lookup": bob, "accounts/relationships": [{}], "search": {"accounts": [bob], "statuses": toots}, "notifications": []}.get(
            path, {"ancestors": [], "descendants": []} if path.endswith("context") else toots if path.endswith("7/statuses") else toots[0])
    mastodon.call = masto
    mastodon.follows = lambda s, user: [mastodon.convert_person({**bob, "acct": f"m{i}@far.example", "display_name": f"Сосед {i}"}) for i in range(3)]
    real = mastodon.server_name
    mastodon.login = lambda data: {"open": real(data["server"]) + "/oauth/authorize"}
    mastodon.finish = lambda url: {"server": "https://mastodon.example", "client_id": "", "client_secret": "", "token": "", "user": "me", "me": "1", "limit": 500}


if __name__ == "__main__":
    when = time.strftime("%a %b %d %H:%M:%S +0000 %Y", time.gmtime(time.time() - 600))
    fake, plain_app = {}, server.create_app

    def with_fake(key):
        app = plain_app(key)
        app.get("/fake/<int:n>")(lambda n: {"count": fake["page" if n else "replies"](n)})
        return app

    server.create_app = with_fake
    port = server.start(tempfile.mkdtemp(), "dev", 5058)
    server_app_page = ROOT / "android/app/src/main/python/core/web/index.html"
    original = server.render_template

    def with_shim(name, **values):
        page = server_app_page.read_text(encoding="utf-8").replace('<script nonce', SHIM + '<script nonce', 1)
        from flask import render_template_string
        return render_template_string(page, **values)

    server.render_template = with_shim
    long = " ".join(["Длинный пост о прогулке вдоль берега."] * 6)
    talk = [tweet(str(210 + i), f"Ответ {i} на ответ", user=u, when=when, legacy={"in_reply_to_status_id_str": up, "in_reply_to_screen_name": "marina_demo", "conversation_id_str": "101"}) for i, (up, u) in enumerate([("201", "boris"), ("210", "anna"), ("201", "vera"), ("201", "gleb")])]
    reply = tweet("201", "Ответ с <b>тегом</b>", when=when, legacy={"in_reply_to_status_id_str": "101", "conversation_id_str": "101"})
    for name in ("HomeLatestTimeline", "HomeTimeline"):
        server.ingest("x", name, "", "", "", x_body(tweet("101", "Два часа искал ошибку https://news.example/a", when=when), *[tweet(str(i), long, when=when) for i in range(110, 125)]))
    for page in ("/following", "/for_you"):
        server.ingest("t", "", page, "", "", t_body(thread("301", "Кто встретил козу?", taken_at=int(time.time()) - 300)))
    server.ingest("x", "TweetDetail", "", "", "x:101", x_body(tweet("101", "Два часа искал ошибку https://news.example/a", when=when), reply, *talk))
    pic = "https://upload.wikimedia.org/wikipedia/commons/thumb/{}"
    shots = [pic.format(n) for n in ("a/a7/Camponotus_flavomarginatus_ant.jpg/960px-Camponotus_flavomarginatus_ant.jpg", "3/3a/Cat03.jpg/960px-Cat03.jpg")]
    fake_open_nets(shots)
    size = {"original_info": {"width": 960, "height": 640}, "ext_alt_text": "Описание снимка"}
    photo = lambda i: {"type": "photo", "media_url_https": shots[i % 2], "url": "", **size}
    clip = {"type": "video", "media_url_https": shots[1], "url": "", **size, "video_info": {"duration_millis": 5000, "variants": [
        {"content_type": "video/mp4", "bitrate": 1, "url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"}]}}
    now = time.strftime("%a %b %d %H:%M:%S +0000 %Y", time.gmtime(time.time() - 60))
    rich = [tweet("401", "Three photos and a video from @anna_demo #море", when=now, legacy={"lang": "en", "extended_entities": {"media": [photo(0), photo(1), photo(2), clip]}}),
            tweet("402", "The weather is nice today, so we went for a long walk along the river.", when=now, legacy={"lang": "en", "extended_entities": {"media": [clip]}}),
            tweet("403", "Смотрите https://x.com/anna_demo/status/404 и https://x.com/anna_demo", when=now, quoted_status_result={"result": tweet("101", "Цитата")})]
    server.ingest("x", "HomeLatestTimeline", "", "", "", x_body(*rich))
    human = lambda user, name, on=False: {"rest_id": user, "core": {"name": name, "screen_name": user}, "avatar": {"image_url": shots[1]}, "relationship_perspectives": {"following": on, "followed_by": True},
                                "is_blue_verified": True, "highlights_info": {"highlighted_tweets": "2"},
                                "legacy": {"followers_count": 12800, "friends_count": 310, "statuses_count": 4521, "location": "Одесса", "created_at": "Tue Mar 03 10:00:00 +0000 2015", "pinned_tweet_ids_str": ["402"],
                                           "profile_banner_url": shots[0], "entities": {"url": {"urls": [{"expanded_url": "https://marina.example/photo"}]}}, "description": "Фотографирую море. Пишу о прогулках и о @olga"}}
    server.ingest("x", "UserByScreenName", "", "", "x:@marina_demo", json.dumps({"user": {"result": human("marina_demo", "Марина")}}))
    server.ingest("x", "UserTweets", "", "", "x:@marina_demo", x_body(*rich))
    server.ingest("x", "UserMedia", "", "", "x:@marina_demo/media", x_body(*rich))
    server.ingest("x", "UserTweetsAndReplies", "", "", "x:@marina_demo/replies", x_body(tweet("405", "Спасибо, очень красиво!", when=now, legacy={"in_reply_to_status_id_str": "9", "in_reply_to_screen_name": "anna_demo"})))
    server.ingest("x", "Following", "", "", "x:@marina_demo/following", json.dumps([{"user_results": {"result": human(f"sea{i}", f"Море {i}", True)}} for i in range(30)]))
    server.ingest("x", "SearchTimeline", "", "", "x:?u:море", json.dumps([{"user_results": {"result": human(f"sea{i}", f"Море {i}")}} for i in range(4)]))
    server.ingest("x", "SearchTimeline", "", "", "x:?p:море", x_body(*rich))
    server.ingest("t", "", "", "", "t:?u:море", t_body(thread("302")))
    # Профиль с нового сайта X: в ленте один пост автора, остальные приходят со страницы
    fresh = [new_tweet(str(600 + i), f"Пост номер {i} с нового сайта X", name="Анна", user="anna_demo", ms=int(time.time() - i * 86400) * 1000,
                       media_entities2=[photo(i)] if i % 2 else []) for i in range(8)]
    server.ingest("x", "HomeLatestTimeline", "", "", "", new_x_body(fresh[0]))
    server.ingest("x", "UserOriginalsTimeline", "", "", "x:@anna_demo", new_x_body(*fresh))
    # Комментарии Threads в новой форме
    said = lambda key, text, who: thread(key, text, user=who, info={"is_reply": True, "reply_to_author": {"username": "olga.demo"}}, taken_at=int(time.time()) - 60)
    server.ingest("t", "", "", "", "t:301", json.dumps({"data": reply_views([said("311", "Я встретил, у моста!", "boris")], [said("312", "И я, вчера вечером", "anna")])}))
    # Видео Threads идёт через ядро: проверяем этот путь на открытом ролике
    media.HOSTS = (*media.HOSTS, "interactive-examples.mdn.mozilla.net")
    server.NETS["t"].CONFIG["media_hosts"] = list(media.HOSTS)
    server.ingest("t", "", "/following", "", "", t_body(thread("303", "Видео из Threads", taken_at=int(time.time()), video_versions=[{"url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"}],
                                                               image_versions2={"candidates": [{"url": shots[1]}]}, original_width=960, original_height=640)))
    flower = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"
    clip_i = lambda key, text, h=1920, **more: insta(key, text, taken_at=int(time.time()) - int(key) % 100 * 60, product_type="clips", video_versions=[{"url": flower}], image_versions2={"candidates": [{"url": shots[1], "width": 960}]}, original_width=1080, original_height=h, **more)
    still = {"image_versions2": {"candidates": [{"url": shots[0], "width": 960}]}, "original_width": 960, "original_height": 640}
    server.ingest("i", "", "https://www.instagram.com/?variant=following", "subs", "", insta_body(insta("801", "Снимок из Instagram #море", taken_at=int(time.time()) - 30, carousel_media=[still, still]), *[clip_i(str(810 + i), f"Ролик {i} из подписок. " + "Длинная подпись про прогулку у моря. " * 4, 1920 if i % 2 else 700) for i in range(3)]))
    server.ingest("i", "", "https://www.instagram.com/reels/", "reels", "", insta_body(*[clip_i(str(820 + i), f"Рекомендованный ролик {i}" + "\n.\n.\nСцена из сериала, который все обсуждают.\n#сериал #кино #тьма #чтопосмотреть #детектив" * (i == 0)) for i in range(6)]))
    server.ingest("i", "", "", "", "i:810", insta_comments(("1", "Какая красота!", "boris", 3), ("2", "Где это снято?", "anna", 0), at=int(time.time()), kids=3))
    fake["replies"] = lambda n: server.ingest("i", "/api/v1/media/810/comments/1/child_comments/", "", "", "i:810", insta_comments(("11", "@boris согласна", "vera", 1), ("12", "@boris и я", "gleb", 0), ("13", "@vera да", "anna", 0), at=int(time.time())))
    for i, words in enumerate(["Heute war das Wetter schön und wir sind lange am Fluss spazieren gegangen.", "Hoy hemos visto el mar por primera vez en muchos años.", "The museum opens again next week after a long renovation."]):
        server.ingest("x", "HomeTimeline", "", "me", "", x_body(tweet(str(500 + i), words, user=f"guest{i}", legacy={"lang": ["de", "es", "en"][i]})), 2)
    # Шумные и тихие авторы: видно, как «Главное» выбирает из сотни постов
    crowd = [tweet(str(7000 + i), f"Мысль номер {i} о том, как прошёл этот день", user="loud" if i % 2 else f"calm{i}", when=time.strftime("%a %b %d %H:%M:%S +0000 %Y", time.gmtime(time.time() - 900 - i * 240))) for i in range(110)]
    server.ingest("x", "HomeLatestTimeline", "", "", "", x_body(*crowd))
    note = lambda i, kind, text: {"itemContent": {"id": i, "notification_icon": kind, "rich_message": {"text": text}, "timestamp_ms": str(int(time.time() * 1000) - 300000),
        "template": {"from_users": [{"user_results": {"result": human(f"sea{n}", f"Море {n}")}} for n in range(3)], "target_objects": [{"tweet_results": {"result": rich[1]}}] if kind == "heart_icon" else []}}}
    server.ingest("x", "NotificationsTimeline", "", "", "x:!", json.dumps({"entries": [note("n1", "heart_icon", "Море 0 и ещё двое отметили ваш пост"), note("n2", "person_icon", "Море 1 читает вас")]}))
    # Каждое обновление «Для меня» приносит новые, но не самые свежие посты
    fake["page"] = lambda n: server.ingest("x", "HomeTimeline", "", "me", "", x_body(*[tweet(str(n * 100 + i), f"Fresh recommendation number {i} of update {n}, and it is about the sea.", user="new", when="Tue Dec 29 10:00:00 +0000 2026", legacy={"lang": "en"}) for i in range(6)]), n)
    print(f"http://127.0.0.1:{port}/open?key=dev", flush=True)
    while True:
        time.sleep(3600)
