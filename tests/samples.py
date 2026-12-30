"""Выдуманные ответы сетей: форма как у настоящих, содержимое придумано."""
import json


def tweet(key, text="Привет", name="Марина", user="marina_demo", when="Wed Dec 30 10:00:00 +0000 2026", legacy=None, **extra):
    return {"__typename": "Tweet", "rest_id": key,
            "core": {"user_results": {"result": {"core": {"name": name, "screen_name": user},
                                                 "avatar": {"image_url": "https://pbs.twimg.com/a.jpg"}}}},
            "legacy": {"id_str": key, "full_text": text, "created_at": when, "favorite_count": 5, "retweet_count": 2, "quote_count": 1,
                       "reply_count": 3, "favorited": False, "retweeted": False, "conversation_id_str": key, "entities": {}, **(legacy or {})}, **extra}


def x_body(*tweets, promoted=()):
    entries = [{"content": {"itemContent": {"tweet_results": {"result": t}, **({"promotedMetadata": {"id": 1}} if i in promoted else {})}}}
               for i, t in enumerate(tweets)]
    return json.dumps({"data": {"home": {"home_timeline_urt": {"instructions": [{"type": "TimelineAddEntries", "entries": entries}]}}}})


def thread(key, text="Привет", user="olga.demo", info=None, **extra):
    return {"thread_items": [{"post": {"pk": key, "code": f"C{key}", "user": {"username": user, "full_name": "Ольга", "profile_pic_url": "https://scontent.cdninstagram.com/a.jpg"},
            "caption": {"text": text}, "taken_at": 1798624800, "like_count": 7, "has_liked": False,
            "text_post_app_info": {"direct_reply_count": 4, "repost_count": 1, **(info or {})}, **extra}}]}


def t_body(*threads):
    return json.dumps({"require": [["x", {"__bbox": {"result": {"data": {"feedData": {"edges": [{"node": {"text_post_app_thread": t}} for t in threads]}}}}}]]})
