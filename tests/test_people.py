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
