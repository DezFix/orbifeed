import json

from core.nets import NETS, threads, x
from core.nets.base import clean_link
from samples import t_body, thread, tweet, x_body


def test_every_network_has_full_config():
    keys = set(x.CONFIG)
    for module in NETS.values():
        assert set(module.CONFIG) == keys
        assert set(module.CONFIG["feeds"]) - {"reels"} == {"subs", "me"}  # рилсы есть не у всех


def test_x_basic_post():
    [p] = x.parse(x_body(tweet("11", "Кофе &amp; хлеб")))
    assert (p["id"], p["text"], p["name"], p["user"]) == ("x:11", "Кофе & хлеб", "Марина", "marina_demo")
    assert (p["likes"], p["reposts"], p["replies"], p["ts"]) == (5, 3, 3, 1798624800)
    assert p["url"] == "https://x.com/marina_demo/status/11"


def test_x_skips_ads_deleted_and_broken():
    broken = tweet("3")
    broken["legacy"]["created_at"] = None
    body = x_body(tweet("1"), tweet("2"), broken, {"__typename": "TweetTombstone"}, tweet("4"), promoted={1})
    assert [p["key"] for p in x.parse(body)] == ["1", "4"]


def test_x_visibility_wrapper_repost_and_quote():
    original = tweet("20", "Оригинал", name="Илья")
    repost = tweet("21", "RT", name="Нина", legacy={"retweeted_status_result": {"result": original}})
    quote = tweet("22", "Смотрите https://t.co/q", quoted_status_result={"result": original},
                  legacy={"quoted_status_id_str": "20", "entities": {"urls": [{"url": "https://t.co/q", "expanded_url": "https://x.com/i/status/20"}]}})
    a, b, c = x.parse(x_body({"__typename": "TweetWithVisibilityResults", "tweet": tweet("19")}, repost, quote))
    assert a["key"] == "19"
    assert (b["key"], b["by"], b["name"]) == ("20", "Нина", "Илья")
    assert (c["text"], c["quote"]["text"], c["link"]) == ("Смотрите", "Оригинал", None)


def test_x_media_links_poll():
    media = [{"type": "photo", "url": "https://t.co/m", "media_url_https": "https://pbs.twimg.com/p.jpg"},
             {"type": "video", "media_url_https": "https://pbs.twimg.com/v.jpg", "video_info": {"variants": [
                 {"content_type": "application/x-mpegURL", "url": "https://video.twimg.com/v.m3u8"},
                 {"content_type": "video/mp4", "bitrate": 800000, "url": "https://video.twimg.com/low.mp4"},
                 {"content_type": "video/mp4", "bitrate": 2000000, "url": "https://video.twimg.com/mid.mp4"},
                 {"content_type": "video/mp4", "bitrate": 9000000, "url": "https://video.twimg.com/big.mp4"}]}},
             {"type": "animated_gif", "media_url_https": "https://pbs.twimg.com/g.jpg", "video_info": {"variants": [
                 {"content_type": "video/mp4", "bitrate": 0, "url": "https://video.twimg.com/g.mp4"}]}}]
    [p] = x.parse(x_body(tweet("1", "Фото https://t.co/m", legacy={"entities": {"media": media[:1]}, "extended_entities": {"media": media}})))
    assert p["text"] == "Фото"
    assert [(m["type"], m["url"].rsplit("/")[-1]) for m in p["media"]] == [("photo", "p.jpg"), ("video", "mid.mp4"), ("gif", "g.mp4")]

    card = {"legacy": {"name": "summary", "binding_values": [{"key": "title", "value": {"string_value": "Трамвай"}}]}}
    [p] = x.parse(x_body(tweet("2", "Читать https://t.co/l", card=card, legacy={"entities": {"urls": [
        {"url": "https://t.co/l", "expanded_url": "https://news.example/a?utm_source=x&id=7"}]}})))
    assert p["link"] == {"url": "https://news.example/a?id=7", "host": "news.example", "title": "Трамвай", "image": ""}

    card = {"legacy": {"name": "poll2choice_text_only", "binding_values": [
        {"key": "choice1_label", "value": {"string_value": "Да"}}, {"key": "choice1_count", "value": {"string_value": "3"}},
        {"key": "choice2_label", "value": {"string_value": "Нет"}}]}}
    [p] = x.parse(x_body(tweet("3", card=card)))
    assert p["poll"] == [{"label": "Да", "count": 3}, {"label": "Нет", "count": 0}]


def test_x_feed_by_request():
    assert x.feed_of("https://x.com/i/api/graphql/abc/HomeLatestTimeline", "", "me") == "subs"
    assert x.feed_of("https://x.com/i/api/graphql/abc/HomeTimeline", "", "subs") == "me"


def test_threads_post_media_quote_repost_ads():
    video = {"video_versions": [{"url": "https://scontent.cdninstagram.com/v.mp4"}], "image_versions2": {"candidates": [{"url": "https://scontent.cdninstagram.com/v.jpg"}]}}
    photo = {"image_versions2": {"candidates": [{"url": "https://scontent.cdninstagram.com/p.jpg"}]}}
    inner = thread("50", "Внутри")["thread_items"][0]["post"]
    link = {"url": "https://l.threads.com/?u=https%3A%2F%2Fnews.example%2Fa%3Futm_medium%3Dt&e=1", "title": "Статья", "display_url": "news.example"}
    a, b, c = threads.parse(t_body(
        thread("1", "Два вложения", carousel_media=[photo, video], info={"link_preview_attachment": link}),
        thread("2", ad_id="99"), {"thread_items": [{"post": None}]},
        thread("3", "Цитата", info={"share_info": {"quoted_post": inner}}),
        thread("4", info={"share_info": {"reposted_post": inner}})))
    assert [m["type"] for m in a["media"]] == ["photo", "video"]
    assert a["link"]["url"] == "https://news.example/a"
    assert (a["likes"], a["replies"], a["url"]) == (7, 4, "https://www.threads.com/@olga.demo/post/C1")
    assert b["quote"]["text"] == "Внутри"
    assert (c["id"], c["by"]) == ("t:50", "Ольга")


def test_threads_reads_several_json_lines():
    text = "for (;;);" + t_body(thread("1")) + "\n" + json.dumps({"label": "x"}) + "\n" + t_body(thread("2"))
    assert [p["key"] for p in threads.parse(text)] == ["1", "2"]


def test_garbage_is_not_an_error():
    for module in NETS.values():
        for text in ("", "<html>", "[]", '{"tweet_results": 5, "thread_items": 5}'):
            assert module.parse(text) == []


def test_clean_link():
    assert clean_link("https://a.example/?fbclid=1&q=%20b") == "https://a.example/?q=+b"
    assert clean_link("https://a.example/?q=%20b") == "https://a.example/?q=%20b"
    assert clean_link("javascript:alert(1)") == ""
