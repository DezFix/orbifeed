"""Номер вошедшего человека в куках X: по нему приложение узнаёт имя."""
import json
import re

import pytest
from core import server
from core.nets import NETS, x
from core.store import Store


@pytest.mark.parametrize("cookies, number", [("a=1; twid=u%3D783214; b=2", "783214"), ('twid="u=12"', "12"), ("auth_token=zz", None)])
def test_account_number(cookies, number):
    found = re.search(x.CONFIG["me_cookie"], cookies)
    assert (found and found[1]) == number


def test_name_is_taken_only_from_a_profile_address():
    name = lambda path: (re.match(x.CONFIG["person_link"], path) or [None, None])[1]
    assert name("/marina_demo") == "marina_demo"
    assert [name(p) for p in ("/i/user/783214", "/home", "/login", "/i/flow/login")] == [None] * 4


def test_every_page_net_describes_it():
    assert all({"me_js", "me_cookie", "me_url", "me_answer", "person_link"} <= set(m.CONFIG) for m in NETS.values())


@pytest.fixture
def store(tmp_path, monkeypatch):
    fresh = Store(str(tmp_path / "a.db"))
    monkeypatch.setattr(server, "store", fresh)
    return fresh


ME = {"__typename": "User", "rest_id": "9", "core": {"name": "Марина", "screen_name": "marina_demo"}, "relationship_counts": {"followers": 12, "following": 3}}


@pytest.mark.parametrize("url", ["https://x.com/i/api/graphql/aB-1/viewerQuery?variables=1", "https://api.x.com/graphql/aB/Viewer?variables=1", "https://api.x.com/1.1/account/settings.json?a=1"])
def test_answers_about_me_are_read(url):
    assert re.search(x.CONFIG["capture"], url) and re.search(x.CONFIG["me_answer"], url.partition("?")[0])


def test_other_answers_are_not_about_me():
    for name in ("ViewerClaimsQuery", "handlesViewerQuery", "UserByScreenName", "HomeTimeline"):
        assert not re.search(x.CONFIG["me_answer"], f"/graphql/a/{name}")
    assert not re.search(x.CONFIG["capture"], "/graphql/a/ViewerClaimsQuery")


@pytest.mark.parametrize("key", ["viewer", "viewer_v2"])
def test_name_and_profile_come_from_the_answer(store, key):
    body = json.dumps({"data": {key: {"user_results": {"result": ME}}}})
    assert any(m in body for m in x.CONFIG["marker"])
    assert server.who("x", body) == "marina_demo"
    assert store.follows("x", "Marina_Demo")["person"]["followers"] == 12


def test_name_from_the_old_site_settings(store):
    assert server.who("x", json.dumps({"screen_name": "marina_demo", "language": "ru"})) == "marina_demo"
    assert server.who("x", json.dumps({"data": {"viewer": {}}})) == "" and server.who("x", "") == ""
    assert server.who("x", json.dumps({"errors": [{"code": 1}]})) == ""


def test_follows_on_the_new_site(store):
    url = "https://x.com/i/api/graphql/SyjA/followingQuery?variables=1"
    assert re.search(x.CONFIG["capture"], url)
    short = {"__typename": "User", "core": {"name": "Анна", "screen_name": "anna"}, "avatar": {"image_url": "https://pbs.twimg.com/a_normal.jpg"}}
    entry = {"content": {"itemContent": {"__typename": "TimelineUser", "user_results": {"result": short}}}}
    body = json.dumps({"data": {"user_result_by_screen_name": {"result": {"__typename": "User", "following_timeline": {"timeline": {"instructions": [{"entries": [entry]}]}}}}}})
    assert server.ingest("x", url, "", "", "x:@me/following", body) == 1
    got = store.follows("x", "me")
    assert ([p["user"] for p in got["people"]], got["guess"]) == (["anna"], False)
