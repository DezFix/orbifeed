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


def new_tweet(key, text="Привет", name="Марина", user="marina_demo", ms=1798624800000, legacy=None, author=None, **extra):
    """Пост в ответах нового сайта X: текст, время и счётчики лежат не в legacy, а рядом."""
    return {"__typename": "Tweet", "rest_id": key,
            "core": {"user_results": {"result": {"__typename": "User", "core": {"name": name, "screen_name": user}, "avatar": {"image_url": "https://pbs.twimg.com/a_normal.jpg"},
                                                 "relationship_counts": {"followers": 10, "following": 3}, **(author or {})}}},
            "counts": {"favorite_count": 5, "retweet_count": 2, "quote_count": 1, "reply_count": 3, "bookmark_count": 0},
            "details": {"full_text": text, "created_at_ms": ms}, "legacy": {"lang": "ru", "entities": {}, **(legacy or {})},
            "media_entities2": [], "url_entities": [], **extra}


def new_x_body(*tweets, timeline="profile_user_originals_timeline"):
    entries = [{"entry_id": f"tweet-{t['rest_id']}", "content": {"__typename": "TimelineTimelineItem", "itemContent": {"__typename": "TimelineTweet", "tweet_results": {"rest_id": t["rest_id"], "result": t}}}} for t in tweets]
    return json.dumps({"data": {"user_result_by_screen_name": {"result": {"__typename": "User", timeline: {"timeline": {"instructions": [
        {"__typename": "TimelineClearCache"}, {"__typename": "TimelineAddEntries", "entries": entries}]}}}}}})


def reply_views(*chains, parent="1"):
    """Комментарии на странице поста Threads: лежат внутри самого поста, а не в thread_items."""
    views = [{"node": {"__typename": "XDTTextAppThreadView", "post_ids": [], "posts": {"edges": [{"node": t["thread_items"][0]["post"]} for t in chain], "page_info": {"has_next_page": True}}}}
             for chain in chains]
    return {"media": {"id": parent, "text_post_app_info": {"direct_replies": {"edges": views, "page_info": {"has_next_page": True}}}}}


def insta(key, text="Привет", user="olga.demo", following=True, **extra):
    """Пост Instagram: лежит в ленте как node.media."""
    return {"pk": key, "id": f"{key}_77", "code": f"C{key}", "taken_at": 1798624800, "caption": {"text": text}, "like_count": 7, "comment_count": 4, "has_liked": False,
            "media_type": 1, "product_type": "feed", "original_width": 1080, "original_height": 1350, "image_versions2": {"candidates": [{"url": "https://scontent.cdninstagram.com/a.jpg", "width": 1080, "height": 1350}]},
            "user": {"pk": "77", "username": user, "full_name": "Ольга", "profile_pic_url": "https://scontent.cdninstagram.com/o.jpg", "friendship_status": {"following": following}}, **extra}


def insta_body(*medias, others=()):
    edges = [{"node": {"media": m, "ad": None, "explore_story": None}} for m in medias] + [{"node": {"media": None, "ad": None, "explore_story": None, **o}} for o in others]
    return json.dumps({"data": {"xdt_api__v1__feed__timeline__connection": {"edges": edges, "page_info": {"has_next_page": True}}}})


def insta_comments(*items, at=1798900000, kids=0):
    return json.dumps({"comments": [{"pk": k, "text": t, "user": {"pk": "5", "username": u, "full_name": "", "profile_pic_url": ""}, "created_at": at, "comment_like_count": n, "child_comment_count": kids} for k, t, u, n in items]})
