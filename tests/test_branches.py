"""Кому отвечает комментарий: сети говорят об этом по-разному, а экран раскладывает ответы по веткам."""
import json

from core.nets import bluesky, mastodon, threads, x
from samples import new_tweet, new_x_body, reply_views, thread, tweet, x_body
from test_open_nets import status, view


def test_who_is_answered():
    old = tweet("2", legacy={"in_reply_to_status_id_str": "1"})
    assert [p["up"] for p in x.parse(x_body(tweet("1"), old))] == ["", "x:1"]
    assert x.parse(new_x_body(new_tweet("3", reply_to_results={"rest_id": "2"})))[0]["up"] == "x:2"
    chain = [thread(k, k) for k in ("2", "3", "4")]
    found = {p["id"]: p["up"] for p in threads.parse(json.dumps(reply_views(chain, [thread("5")])), every=True)}
    assert found == {"t:2": "", "t:3": "t:2", "t:4": "t:3", "t:5": ""}
    up = "at://did:plc:anna/app.bsky.feed.post/k1"
    assert bluesky.convert(view("k2", record={"reply": {"root": {"uri": up}, "parent": {"uri": up}}}))["up"] == "b:did:plc:anna/k1"
    assert mastodon.convert({**status(5), "in_reply_to_id": "4"})["up"] == "m:4"
