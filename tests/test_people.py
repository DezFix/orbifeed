import json

import pytest
from core import langs, server
from core.nets import threads, x
from core.store import Store
from samples import t_body, thread, tweet, x_body


@pytest.fixture
def store(tmp_path, monkeypatch):
    fresh = Store(str(tmp_path / "a.db"))
    monkeypatch.setattr(server, "store", fresh)
    return fresh


def x_person(user="Marina_Demo", **legacy):
    return {"rest_id": "9", "core": {"name": "Марина &amp; Ко", "screen_name": user}, "avatar": {"image_url": "https://pbs.twimg.com/a_normal.jpg"},
            "relationship_perspectives": {"following": False, "followed_by": True},
            "legacy": {"followers_count": 10, "friends_count": 3, "description": "Пишу https://t.co/z",
                       "entities": {"description": {"urls": [{"url": "https://t.co/z", "expanded_url": "https://site.example/?utm_source=x"}]}}, **legacy}}


def test_x_person_page(store):
    profile = json.dumps({"data": {"user": {"result": x_person()}}})
    assert server.ingest("x", "UserByScreenName", "", "", "x:@marina_demo", profile) == 1
    posts = x_body(tweet("1", user="marina_demo"), tweet("2", user="other"))
    assert server.ingest("x", "UserTweets", "", "", "x:@marina_demo", posts) == 1
    page = store.person("x:@MARINA_demo")
    assert (page["person"]["name"], page["person"]["about"], page["person"]["follows_you"]) == ("Марина & Ко", "Пишу https://site.example/", True)
    assert page["person"]["avatar"] == "https://pbs.twimg.com/a_400x400.jpg"
    assert [p["id"] for p in page["posts"]] == ["x:1"]
    store.set_following("x:@marina_demo", True)
    store.set_following("x:@marina_demo", True)
    again = store.person("x:@marina_demo")["person"]
    assert (again["following"], again["followers"]) == (True, 11)
    assert store.feed("subs") == []  # чужая страница не попадает в ленту


def test_threads_person_and_whole_chain(store):
    person = {"username": "olga.demo", "full_name": "Ольга", "biography": "Козы", "follower_count": 5, "hd_profile_pic_versions": [],
              "profile_pic_url": "https://scontent.cdninstagram.com/a.jpg", "friendship_status": {"following": True}}
    server.ingest("t", "", "", "", "t:@olga.demo", json.dumps({"data": {"user": person}}))
    assert store.person("t:@olga.demo")["person"]["following"] is True
    chain = {"thread_items": thread("1")["thread_items"] + thread("2", info={"is_reply": True})["thread_items"]}
    assert [p["key"] for p in threads.parse(t_body(chain))] == ["1"]
    assert [p["key"] for p in threads.parse(t_body(chain), every=True)] == ["1", "2"]


def test_x_notices(store):
    who = {"user_results": {"result": x_person()}}
    like = {"id": "n1", "notification_icon": "heart_icon", "rich_message": {"text": "Марина liked your post"}, "timestamp_ms": "1798624800000",
            "template": {"from_users": [who], "target_objects": [{"tweet_results": {"result": tweet("5", "Мой пост")}}]}}
    body = json.dumps({"data": {"viewer_v2": {"entries": [{"itemContent": like}, {"itemContent": {"tweet_results": {"result": tweet("6", "Ответ")}}}, {"itemContent": {"cursorType": "Top"}}]}}})
    assert server.ingest("x", "NotificationsTimeline", "", "", "x:!", body) == 2
    found = {n["kind"]: n for n in store.notices()}
    assert found["like"]["people"][0]["id"] == "x:@Marina_Demo" and found["like"]["post"]["text"] == "Мой пост"
    assert found["reply"]["post"]["text"] == "Ответ"


def test_language_and_links():
    [a, b] = x.parse(x_body(tweet("1", legacy={"lang": "en"}), tweet("2", legacy={"lang": "zxx"})))
    assert (a["lang"], b["lang"]) == ("en", "none")
    import re
    for path, ok in (("/anna_1", True), ("/home", False), ("/homer", True), ("/i/lists/1", False), ("/settings", False)):
        assert bool(re.match(x.CONFIG["person_link"], path)) is ok, path


def test_best_language_file():
    models = [{"architecture": a, "releaseStatus": s} for a, s in (("base", "Release Desktop"), ("tiny", "Release"), ("base-memory", "Release"), ("tiny", None))]
    assert langs.best(models) == models[2]
    assert langs.best(models[3:]) is None


def test_language_paths_are_closed(tmp_path):
    box = langs.Langs(str(tmp_path / "langs"))
    (tmp_path / "langs" / "en-ru").mkdir(parents=True)
    assert box.path("en-ru", "model") and not box.path("en-ru", "../../a.db") and not box.path("..", "model")


def test_search(store):
    users = json.dumps({"entries": [{"itemContent": {"user_results": {"result": x_person("anna")}}}, {"itemContent": {"user_results": {"result": x_person("boris")}}}]})
    assert server.ingest("x", "SearchTimeline", "", "", "x:?u:а", users) == 2
    assert [p["user"] for p in store.found("x:?u:а")["people"]] == ["anna", "boris"]
    server.ingest("x", "SearchTimeline", "", "", "x:?p:а", x_body(tweet("1"), tweet("2")))
    assert [p["key"] for p in store.found("x:?p:а")["posts"]] == ["1", "2"] and store.found("x:?p:а")["people"] == []
    server.ingest("t", "", "", "", "t:?u:а", t_body(thread("1"), thread("2")))
    assert [p["id"] for p in store.found("t:?u:а")["people"]] == ["t:@olga.demo"]


def test_reply_shows_what_it_answers(store):
    in_talk = lambda parent: {"in_reply_to_status_id_str": parent, "conversation_id_str": "1"}
    root = tweet("1", when="Wed Dec 30 08:00:00 +0000 2026")
    reply = tweet("2", when="Wed Dec 30 09:00:00 +0000 2026", legacy=in_talk("1"))
    answer = tweet("3", when="Wed Dec 30 10:00:00 +0000 2026", legacy=in_talk("2"))
    server.ingest("x", "TweetDetail", "", "", "x:2", x_body(root, reply, answer, tweet("9")))
    assert [p["id"] for p in store.comments("x:2")] == ["x:1", "x:3"]


def test_language_name_is_checked(tmp_path):
    box = langs.Langs(str(tmp_path / "langs"))
    box.get("../a-b")
    assert box.state() == {"ready": {}, "busy": {}, "errors": {}}


def test_person_page_keeps_reposts_in_place_and_shows_known_posts(store):
    server.ingest("x", "HomeLatestTimeline", "", "", "", x_body(tweet("5", user="anna", when="Wed Dec 30 07:00:00 +0000 2026")))
    assert [p["id"] for p in store.person("x:@anna")["posts"]] == ["x:5"]  # виден до загрузки страницы
    old = tweet("1", user="other", when="Tue Jan 05 10:00:00 +0000 2021")
    repost = tweet("8", user="anna", name="Анна", when="Wed Dec 30 09:00:00 +0000 2026", legacy={"retweeted_status_result": {"result": old}})
    server.ingest("x", "UserTweets", "", "", "x:@Anna", x_body(tweet("9", user="anna", when="Wed Dec 30 10:00:00 +0000 2026"), repost, tweet("7", user="anna", when="Wed Dec 30 08:00:00 +0000 2026")))
    posts = store.person("x:@anna")["posts"]
    assert [p["id"] for p in posts] == ["x:9", "x:1", "x:7", "x:5"]
    assert posts[1]["by"] == "Анна"


def test_threads_notices(store):
    media = {"pk": "77", "code": "CX", "user": {"username": "me.demo"}, "text_post_app_info": {"direct_reply_count": 2}, "taken_at": 1798624000, "like_count": 3, "has_liked": False}
    row = lambda i, name, **more: {"node": {"__typename": "XTHNotificationFeedRow", "edge_id": i, "timestamp": 1798624800, "icon": None, "notif_name": name, "title": {"text": "olga.demo"},
        "body": {"text": "нравится ваш пост"}, "subtitle": {"text": "Козы"}, "sender_users": {"edges": [{"node": {"username": "olga.demo", "id": "1"}}]}, "ufi_media": None, **more}}
    server.ingest("t", "", "/following", "subs", "", t_body(thread("77", "Мой пост")))
    body = json.dumps({"data": {"notifications": {"edges": [{"node": {"__typename": "XTHNotifFeedBucketHeader"}}, row("1", "post_like", ufi_media=media), row("2", "new_follower"), row("3", "")]}}})
    assert server.ingest("t", "", "", "", "t:!", body) == 3
    found = {n["id"]: n for n in store.notices()}
    assert (found["t:!1"]["kind"], found["t:!1"]["text"], found["t:!1"]["post"]["id"]) == ("like", "olga.demo нравится ваш пост", "t:77")
    assert (found["t:!2"]["kind"], found["t:!2"]["people"][0]["id"], found["t:!3"]["kind"]) == ("follow", "t:@olga.demo", "other")
    assert store.post("t:77")["text"] == "Мой пост"  # пустой пост из уведомления не затёр настоящий


def test_full_x_profile(store):
    who = x_person("anna", statuses_count=54, location="Одесса", pinned_tweet_ids_str=["1"], created_at="Tue Mar 03 10:00:00 +0000 2015",
                   entities={"url": {"urls": [{"url": "https://t.co/s", "expanded_url": "https://anna.example/?utm_source=x"}]}})
    who.update(is_blue_verified=True, highlights_info={"highlighted_tweets": "3"})
    server.ingest("x", "UserByScreenName", "", "", "x:@anna", json.dumps({"data": {"user": {"result": who}}}))
    old, new = tweet("1", user="anna", when="Tue Jan 05 10:00:00 +0000 2021"), tweet("2", user="anna")
    server.ingest("x", "UserTweets", "", "", "x:@anna", x_body(new, old))
    page = store.person("x:@Anna")
    p = page["person"]
    assert (p["posts"], p["place"], p["site"], p["verified"], p["highlights"], p["joined"]) == (54, "Одесса", "https://anna.example/", True, True, 1425376800)
    assert [(q["id"], q["pin"]) for q in page["posts"]] == [("x:1", True), ("x:2", False)]
    # Неполный ответ не стирает известное
    server.ingest("x", "UserByScreenName", "", "", "x:@anna/media", json.dumps({"data": {"user": {"result": x_person("anna")}}}))
    assert store.person("x:@anna")["person"]["place"] == "Одесса"


def test_profile_tabs_do_not_mix(store):
    talk = {"in_reply_to_status_id_str": "8", "in_reply_to_screen_name": "boris"}
    photo = {"extended_entities": {"media": [{"type": "photo", "media_url_https": "https://pbs.twimg.com/media/a.jpg"}]}}
    server.ingest("x", "UserTweets", "", "", "x:@anna", x_body(tweet("1", user="anna"), tweet("5", user="anna", legacy={"in_reply_to_status_id_str": "1", "in_reply_to_screen_name": "anna"})))
    server.ingest("x", "UserTweetsAndReplies", "", "", "x:@anna/replies", x_body(tweet("8", user="boris"), tweet("2", user="anna", legacy=talk)))
    server.ingest("x", "UserMedia", "", "", "x:@anna/media", x_body(tweet("3", user="anna", legacy=photo)))
    ids = lambda page: {p["id"] for p in store.person(page)["posts"]}
    assert ids("x:@anna") == {"x:1", "x:5", "x:3"}
    assert ids("x:@anna/replies") == {"x:2", "x:5"}
    assert ids("x:@anna/media") == {"x:3"}
    assert (store.post("x:2")["reply_to"], store.post("x:5")["reply_to"]) == ("boris", "")


def test_threads_profile_tabs(store):
    answer = {"thread_items": thread("1", user="boris")["thread_items"] + thread("2", info={"is_reply": True, "reply_to_author": {"username": "boris"}})["thread_items"]}
    server.ingest("t", "", "", "", "t:@olga.demo/replies", t_body(answer))
    [p] = store.person("t:@olga.demo/replies")["posts"]
    assert (p["id"], p["reply_to"]) == ("t:2", "boris")
    server.ingest("t", "", "", "", "t:@olga.demo/reposts", t_body(thread("7", user="boris")))
    assert [p["id"] for p in store.person("t:@olga.demo/reposts")["posts"]] == ["t:7"]
    server.ingest("t", "", "", "", "t:@olga.demo", t_body(thread("9"), thread("4", info={"pinned_post_info": {"is_pinned_to_profile": True}})))
    assert [p["id"] for p in store.person("t:@olga.demo")["posts"]] == ["t:4", "t:9"]


def test_tab_address_works(store):
    client = server.create_app("k").test_client()
    client.get("/open?key=k", base_url="http://127.0.0.1")
    assert client.get("/api/person/x%3A%40anna%2Fmedia", base_url="http://127.0.0.1").get_json() == {"person": None, "posts": []}


def test_big_banner_and_text_from_pieces():
    assert x.big_banner("https://pbs.twimg.com/profile_banners/9/17") == "https://pbs.twimg.com/profile_banners/9/17/1500x500"
    assert x.big_banner("") == ""
    pieces = {"text_fragments": {"fragments": [{"plaintext": "Козы "}, {"plaintext": "у моря"}]}}
    assert threads.parse(t_body(thread("1", info=pieces, caption=None)))[0]["text"] == "Козы у моря"


def test_my_follows(store):
    # Пока сеть списка не показала, в нём авторы из «Подписок»
    server.ingest("x", "HomeLatestTimeline", "", "", "", x_body(tweet("1", user="boris"), tweet("2", user="boris"), tweet("3", user="me")))
    got = store.follows("x", "Me")
    assert ([p["user"] for p in got["people"]], got["guess"]) == (["boris"], True)
    users = json.dumps({"entries": [{"itemContent": {"user_results": {"result": x_person("anna")}}}, {"itemContent": {"user_results": {"result": x_person("vera")}}}]})
    server.ingest("x", "UserByScreenName", "", "", "x:@me/following", json.dumps({"data": {"user": {"result": x_person("me")}}}))
    assert store.follows("x", "me")["guess"] is True  # на той же странице приходит и сам профиль, это ещё не список
    assert server.ingest("x", "Following", "", "", "x:@me/following", users) == 2
    got = store.follows("x", "Me")
    assert ([p["user"] for p in got["people"]], got["guess"], got["person"]["user"]) == (["anna", "vera"], False, "me")
    store.add_found("x:?u:а", [], [])
    assert len(store.follows("x", "me")["people"]) == 2
