"""«Главное»: короткая подборка из «Подписок» по интересам."""
import time

import pytest
from core.nets.base import new_post
from core.store import PORTION, Store


@pytest.fixture
def store(tmp_path):
    return Store(str(tmp_path / "a.db"))


def post(n, user="anna", net="x", ago=600, **more):
    return new_post(net, str(n), **{"user": user, "name": user, "text": f"Пост {n}", "ts": int(time.time()) - ago - int(str(n)[-3:]), "likes": 5, **more})


ids = lambda posts: [p["key"] for p in posts]


def test_few_posts_are_all_shown(store):
    store.add_feed("subs", [post(i) for i in range(12)])
    store.pick()
    assert len(store.main()) == 12 and store.rest()["count"] == 0


def test_portion_is_short_and_varied(store):
    loud = [post(1000 + i, "loud") for i in range(150)]
    quiet = [post(2000 + i, f"quiet{i}") for i in range(20)]
    store.add_feed("subs", loud + quiet)
    store.pick()
    got = store.main()
    assert len(got) <= PORTION and sum(p["user"] == "loud" for p in got) == 3
    assert sum(p["user"].startswith("quiet") for p in got) == 20
    assert store.rest()["count"] == 170 - len(got) and len(store.rest(500)) == 170 - len(got)
    assert [p["ts"] for p in got] == sorted((p["ts"] for p in got), reverse=True)


def test_interest_decides(store):
    posts = [post(i, f"u{i}") for i in range(100, 300)]
    store.add_feed("subs", posts)
    for n in (150, 151, 152):
        store.signals([["open", f"x:{n}"], ["read", f"x:{n}"], ["media", f"x:{n}"]])
    store.signals([["less", "x:100"], ["person", "x:@U153"], ["unknown", "x:101"], ["open", "x:нет"]])
    store.pick()
    got = {p["key"]: p["why"] for p in store.main()}
    assert {"150", "151", "152"} <= set(got) and got["150"] == "Вам интересен этот автор" and "100" not in got


def test_choice_is_stable_and_later_batches_are_small(store):
    store.add_feed("subs", [post(i, f"u{i}") for i in range(100, 200)])
    store.pick()
    before = set(ids(store.main()))
    assert len(before) == PORTION
    store.pick()
    assert set(ids(store.main())) == before
    store.add_feed("subs", [post(i, f"v{i}") for i in range(300, 350)])
    store.pick()
    after = set(ids(store.main()))
    assert before < after and len(after - before) == 10  # порция уже набрана: берём пятую часть


def test_room_is_left_for_slow_networks(store):
    store.add_feed("subs", [post(i, f"u{i}") for i in range(100, 200)])
    store.pick(left=1)
    assert len(store.main()) == PORTION // 2 and store.rest()["count"] == 0
    store.add_feed("subs", [post(i, f"t{i}", net="t") for i in range(100, 200)])
    store.pick()
    got = store.main()
    assert len(got) == PORTION and any(p["net"] == "t" for p in got)


def test_same_text_once_and_old_posts_wait(store):
    text = "Одна и та же новость, которую разнесли по всем сетям сразу"
    store.add_feed("subs", [post(100 + i, f"u{i}", text=text, likes=900) for i in range(5)] + [post(200 + i, f"w{i}") for i in range(60)])
    store.add_feed("subs", [post(900 + i, f"o{i}", ago=5 * 86400) for i in range(30)])
    store.pick()
    got = store.main()
    assert sum(p["text"] == text for p in got) == 1 and not any(p["user"].startswith("o") for p in got)
    store.add_feed("subs", [post(800 + i, f"y{i}", ago=5 * 86400) for i in range(30)])
    store.pick(least=10)  # человек сам попросил посты постарше
    assert sum(p["user"].startswith("y") for p in store.main()) == 10


def test_popular_for_its_author(store):
    store.add_feed("subs", [post(100 + i, f"u{i // 5}", likes=1000 if i == 7 else 10, ago=40000) for i in range(100)])
    store.pick()
    assert {p["key"]: p["why"] for p in store.main()}["107"] == "Набрал больше обычного"


def test_old_database_gets_a_choice_at_once(tmp_path):
    import sqlite3
    db = sqlite3.connect(tmp_path / "old.db")
    db.executescript("CREATE TABLE feeds(feed TEXT, id TEXT, seen REAL, PRIMARY KEY(feed, id)); CREATE TABLE authors(id TEXT PRIMARY KEY, weight REAL); INSERT INTO authors VALUES('x:Anna', 3);")
    db.close()
    s = Store(str(tmp_path / "old.db"))
    s.add_feed("subs", [post(i, f"u{i}") for i in range(100, 200)] + [post(500, "anna")])
    assert "500" in ids(s.main())
    s.clear()
    assert s.db.execute("SELECT COUNT(*) FROM authors").fetchone()[0] == 1  # очистка постов не стирает интересы


def test_old_posts_are_better_than_an_empty_feed(store):
    store.add_feed("subs", [post(100 + i, f"o{i}", ago=5 * 86400) for i in range(30)])
    store.pick(left=1)
    store.pick()
    assert len(store.main()) == 10
    store.pick()
    assert len(store.main()) == 10  # каждое обновление не добавляет ещё десять
    store.add_feed("subs", [post(200 + i, f"n{i}") for i in range(3)])
    store.pick()
    assert len(store.main()) == 13


def test_feed_emptied_by_an_earlier_version_recovers(store):
    store.add_feed("subs", [post(100 + i, f"o{i}", ago=5 * 86400) for i in range(4)])
    store.db.execute("UPDATE feeds SET pick = 0")
    store.pick()
    assert len(store.main()) == 4 and store.rest()["count"] == 0
