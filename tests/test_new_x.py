"""Новый сайт X (декабрь 2026): другие имена запросов и другая форма ответов."""
import json
import re

import pytest
from core import server
from core.nets import x
from core.store import Store
from samples import new_tweet, new_x_body


@pytest.fixture
def store(tmp_path, monkeypatch):
    fresh = Store(str(tmp_path / "a.db"))
    monkeypatch.setattr(server, "store", fresh)
    return fresh


def profile(**extra):
    return json.dumps({"data": {"user_result_by_screen_name": {"result": {
        "__typename": "User", "core": {"name": "Марина", "screen_name": "marina_demo", "created_at_ms": 1425376800000}, "legacy": {"withheld_scope": ""},
        "avatar": {"image_url": "https://pbs.twimg.com/a_normal.jpg"}, "banner": {"image_url": "https://pbs.twimg.com/profile_banners/9/17"}, "location": {"location": "Одесса"},
        "profile_bio": {"description": "Пишу https://t.co/z", "entities": {"description": {"urls": [{"url": "https://t.co/z", "expanded_url": "https://site.example/"}]},
                                                                         "url": {"urls": [{"url": "https://t.co/s", "expanded_url": "https://marina.example/?utm_source=x"}]}}},
        "relationship_counts": {"followers": 100, "following": 7}, "tweet_counts": {"tweets": 54}, "privacy": {"protected": False},
        "relationship_perspectives": {"following": True, "followed_by": True}, "verification": {"is_blue_verified": True}, "highlights_info": {"highlighted_tweets": "3"}, **extra}}}})


@pytest.mark.parametrize("name", ["UserOriginalsTimeline", "UserRepliesTimeline", "UserRepostsTimeline", "UserPhotoTimeline", "UserVideoTimeline", "UserHighlightsTweets", "UserByScreenName",
                                  "UserTweets", "UserTweetsAndReplies", "UserMedia", "HomeTimeline", "HomeLatestTimelineQuery", "TweetDetail", "NotificationsTimeline", "SearchTimeline", "SearchByRawQuery"])
def test_answers_are_read(name):
    assert re.search(x.CONFIG["capture"], f"https://api.x.com/graphql/Ews-IOAZEfG4bM9tFv0UCw/{name}?variables=1")


def test_profile_shows_past_posts(store):
    assert server.ingest("x", "UserByScreenName", "", "", "x:@marina_demo", profile()) == 1
    body = new_x_body(new_tweet("3"), new_tweet("2", ms=1798538400000), new_tweet("1", ms=1798452000000))
    assert any(m in body for m in x.CONFIG["marker"]) and any(m in profile() for m in x.CONFIG["marker"])
    server.ingest("x", "UserOriginalsTimeline", "", "", "x:@marina_demo", body)
    page = store.person("x:@marina_demo")
    assert [p["id"] for p in page["posts"]] == ["x:3", "x:2", "x:1"]
    p = page["person"]
    assert (p["name"], p["followers"], p["follows"], p["posts"], p["place"], p["site"], p["joined"]) == ("Марина", 10, 3, 54, "Одесса", "https://marina.example/", 1425376800)
    assert (p["about"], p["banner"]) == ("Пишу https://site.example/", "https://pbs.twimg.com/profile_banners/9/17/1500x500")
    # Автор внутри поста описан коротко: молчание о подписке и галочке не значит «нет»
    assert (p["following"], p["follows_you"], p["verified"], p["highlights"]) == (True, True, True, True)


def test_new_post_fields():
    media = [{"type": "photo", "media_url_https": "https://pbs.twimg.com/media/a.jpg", "original_info": {"width": 4, "height": 3}, "ext_alt_text": "Море"},
             {"type": "video", "media_url_https": "https://pbs.twimg.com/b.jpg", "video_info": {"duration_millis": 5000, "variants": [
                 {"content_type": "application/x-mpegURL", "url": "https://video.twimg.com/a.m3u8"}, {"content_type": "video/mp4", "bitrate": 288000, "url": "https://video.twimg.com/a.mp4"}]}}]
    full = new_tweet("5", "Читайте https://t.co/aa https://t.co/media", media_entities2=media, perspective={"favorited": True, "retweeted": False},
                     url_entities=[{"url": "https://t.co/aa", "expanded_url": "https://site.example/a"}], quoted_tweet_results={"rest_id": "4", "result": new_tweet("4", "Цитата", user="anna")})
    [p] = x.parse(new_x_body(full))
    assert (p["text"], p["ts"], p["lang"], p["likes"], p["reposts"], p["replies"], p["liked"], p["reposted"]) == ("Читайте https://site.example/a", 1798624800, "ru", 5, 3, 3, True, False)
    assert [m["type"] for m in p["media"]] == ["photo", "video"] and p["media"][1]["url"].endswith(".mp4") and p["quote"]["text"] == "Цитата"
    note = {"note_tweet_results": {"result": {"text": "Очень длинный текст", "entity_set": {"urls": []}}}}
    assert x.parse(new_x_body(new_tweet("6", "Очень…", note_tweet=note)))[0]["text"] == "Очень длинный текст"


def test_new_repost_and_reply(store):
    repost = new_tweet("8", user="anna", name="Анна", legacy={"retweeted_status_results": {"result": new_tweet("1", user="other", ms=1609840800000)}})
    server.ingest("x", "UserRepostsTimeline", "", "", "x:@anna/reposts", new_x_body(repost))
    [p] = store.person("x:@anna/reposts")["posts"]
    assert (p["id"], p["by"], p["at"]) == ("x:1", "Анна", 1798624800)
    [r] = x.parse(new_x_body(new_tweet("9", reply_to_results={"rest_id": "7"}, reply_to_user_results={"result": {"core": {"screen_name": "boris"}}})))
    assert (r["is_reply"], r["reply_to"]) == (True, "boris")


def test_ads_are_dropped_but_earned_posts_stay():
    def shown(key, kind):
        body = json.loads(new_x_body(new_tweet("1"), new_tweet("2")))
        timeline = body["data"]["user_result_by_screen_name"]["result"]["profile_user_originals_timeline"]["timeline"]
        timeline["instructions"][1]["entries"][1]["content"]["itemContent"][key] = {"disclosure_type": kind}
        return [p["id"] for p in x.parse(json.dumps(body), True)]

    for key in ("promotedMetadata", "promoted_metadata"):
        assert shown(key, "NoDisclosure") == ["x:1"]
        assert shown(key, "Earned") == ["x:1", "x:2"]  # обычный пост, из которого когда-то сделали рекламу
