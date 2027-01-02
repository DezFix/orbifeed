"""Instagram: лента без рекламы, рилсы отдельно, комментарии, люди, ссылки."""
import json
import re

import pytest

from core import server
from core.nets import instagram
from core.store import Store
from samples import insta, insta_body, insta_comments

FOLLOWING, REELS = "https://www.instagram.com/?variant=following", "https://www.instagram.com/reels/Cabc/"
VIDEO = {"product_type": "clips", "video_versions": [{"url": "https://scontent.cdninstagram.com/v.mp4"}]}


@pytest.fixture
def store(tmp_path, monkeypatch):
    fresh = Store(str(tmp_path / "a.db"))
    monkeypatch.setattr(server, "store", fresh)
    return fresh


def ids(posts):
    return [p["id"] for p in posts]


def test_feed_has_no_ads_and_no_strangers(store):
    ad = {"ad": {"items": [insta("3")]}}
    body = insta_body(insta("1"), insta("2", following=False), others=[ad, {"explore_story": {"media": insta("4")}}])
    assert ids(instagram.parse(body)) == ["i:1", "i:2", "i:4"]
    assert server.ingest("i", "https://www.instagram.com/graphql/query", FOLLOWING, "subs", "", body) == 1
    assert ids(store.feed("subs")) == ["i:1"]


def test_post_fields():
    still = {"image_versions2": {"candidates": [{"url": "https://scontent.cdninstagram.com/b.jpg", "width": 1080}]}, "code": "Cx", "pk": "9"}
    p = instagram.parse(insta_body(insta("1", "Море", carousel_media=[still, {**still, **VIDEO}], clips_metadata={"music_info": {"music_asset_info": {"title": "Волны", "display_artist": "Хор"}}})))[0]
    assert (p["url"], p["user"], p["text"], p["likes"], p["replies"]) == ("https://www.instagram.com/p/C1/", "olga.demo", "Море", 7, 4)
    assert [m["type"] for m in p["media"]] == ["photo", "video"]
    assert p["music"] == "Волны — Хор"


def test_hidden_or_missing_numbers_do_not_break_a_post():
    p = instagram.parse(insta_body(insta("1", like_count=-1, comment_count=None, caption=None)))[0]
    assert (p["likes"], p["replies"], p["text"]) == (0, 0, "")


def test_reels_stay_out_of_the_common_feed(store):
    server.ingest("i", "", REELS, "reels", "", insta_body(insta("1", following=False, **VIDEO), insta("2", following=False, **VIDEO)))
    server.ingest("i", "", FOLLOWING, "subs", "", insta_body(insta("3", **VIDEO), insta("4")))
    assert ids(store.feed("me")) == [] and ids(store.feed("subs")) == ["i:3", "i:4"]
    assert ids(store.reels(True)) == ["i:1", "i:2"]
    assert ids(store.reels(False)) == ["i:3"]
    store.reels_seen(["i:1"])
    server.ingest("i", "", REELS, "reels", "", insta_body(insta("1", **VIDEO)))
    assert ids(store.reels(True)) == ["i:2"]


def test_comments_with_replies(store):
    server.ingest("i", "", FOLLOWING, "subs", "", insta_body(insta("1")))
    nested = json.loads(insta_comments(("5", "Красиво", "anna", 2)))
    nested["comments"][0]["preview_child_comments"] = json.loads(insta_comments(("6", "Да!", "boris", 0)))["comments"]
    assert server.ingest("i", "", "", "", "i:1", json.dumps(nested)) == 2
    got = store.comments("i:1")
    assert [(c["id"], c["user"], c["likes"], c["flat"]) for c in got] == [("i:c5", "anna", 2, True), ("i:c6", "boris", 0, True)]
    assert [c["up"] for c in got] == ["", "i:c5"]
    assert store.person("i:@anna")["posts"] == []  # комментарий — не пост


def test_replies_come_by_button(store):
    server.ingest("i", "", FOLLOWING, "subs", "", insta_body(insta("1")))
    server.ingest("i", "", "", "", "i:1", insta_comments(("5", "Что за сериал?", "anna", 2), kids=2))
    answers = json.dumps({"child_comments": json.loads(insta_comments(("6", "«Тьма»", "boris", 0), ("7", "Спасибо", "anna", 0)))["comments"], "child_comment_count": 2})
    url = "https://www.instagram.com/api/v1/media/1/comments/5/child_comments/?min_id="
    assert server.ingest("i", url, "", "", "i:1", answers) == 2
    assert [(c["id"], c["up"], c["replies"]) for c in store.comments("i:1")] == [("i:c5", "", 2), ("i:c6", "i:c5", 0), ("i:c7", "i:c5", 0)]
    # Тот же ответ без указания, кому он, место в разговоре не теряет
    server.ingest("i", "", "", "", "i:1", insta_comments(("6", "«Тьма»", "boris", 1)))
    assert store.comments("i:1")[1]["up"] == "i:c5"


def test_description_keeps_tags(store):
    clip = insta("1", "Лучшая сцена\n.\n.\n.\n#тьма #dark", **VIDEO)
    server.ingest("i", "", REELS, "reels", "", insta_body(clip))
    assert store.reels(True)[0]["text"] == "Лучшая сцена\n\n#тьма #dark"
    server.ingest("i", "", REELS, "reels", "", insta_body({**clip, "caption": None}))
    assert store.reels(True)[0]["text"] == "Лучшая сцена\n\n#тьма #dark"


def test_people(store):
    user = {"pk": "77", "username": "olga.demo", "full_name": "Ольга", "biography": "Море", "follower_count": 10, "following_count": 3, "media_count": 5, "is_private": False, "is_verified": True,
            "friendship_status": {"following": True, "followed_by": False}, "hd_profile_pic_url_info": {"url": "https://scontent.cdninstagram.com/hd.jpg"}, "bio_links": [{"url": "https://l.instagram.com/?u=https%3A%2F%2Folga.example%2F"}]}
    server.ingest("i", "", "", "", "i:@olga.demo", json.dumps({"data": {"user": user}}))
    p = store.person("i:@olga.demo")["person"]
    assert (p["name"], p["followers"], p["follows"], p["following"], p["verified"], p["site"]) == ("Ольга", 10, 3, True, True, "https://olga.example/")
    listing = json.dumps({"users": [{"pk": "1", "username": "anna", "full_name": "Анна", "profile_pic_url": ""}], "big_list": False})
    server.ingest("i", "https://www.instagram.com/api/v1/friendships/77/following/?count=12", "", "", "i:@olga.demo/following", listing)
    assert [x["user"] for x in store.follows("i", "olga.demo")["people"]] == ["anna"]


@pytest.mark.parametrize("path, code", [("/p/DhqWAJaP_k0/", "DhqWAJaP_k0"), ("/reel/DhqWAJaP_k0/", "DhqWAJaP_k0"), ("/olga.demo/reel/DhqWAJaP_k0/", "DhqWAJaP_k0"), ("/reels/DhqWAJaP_k0", "DhqWAJaP_k0"), ("/reels/audio/123/", None), ("/share/p/abc/", None), ("/olga.demo/", None)])
def test_post_links(path, code):
    found = re.search(instagram.CONFIG["post_link"], path)
    assert (found and found[1]) == code


def test_person_links():
    name = lambda path: (re.match(instagram.CONFIG["person_link"], path) or [None, None])[1]
    assert name("/olga.demo/") == "olga.demo" and name("/p.anna/") == "p.anna"
    assert [name(p) for p in ("/explore/", "/reels/", "/direct/", "/accounts/", "/p/abc/")] == [None] * 5


def test_what_it_can(store):
    nets = server.public_nets()
    assert "repost" not in nets["i"]["can"] and "send" not in nets["i"]["can"] and "repost" in nets["x"]["can"]
    assert "reels" in nets["i"]["feeds"] and "reels" not in nets["t"]["feeds"]
