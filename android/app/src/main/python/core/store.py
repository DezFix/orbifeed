"""Хранилище на телефоне: посты, комментарии, сохранённое, настройки."""
import json
import sqlite3
import threading
import time

KEEP = 1500

SCHEMA = """
CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, net TEXT, ts INTEGER, data TEXT, seen REAL);
CREATE TABLE IF NOT EXISTS feeds(feed TEXT, id TEXT, seen REAL, PRIMARY KEY(feed, id));
CREATE TABLE IF NOT EXISTS comments(parent TEXT, id TEXT, pos INTEGER, PRIMARY KEY(parent, id));
CREATE TABLE IF NOT EXISTS saved(id TEXT PRIMARY KEY, data TEXT, at REAL);
CREATE TABLE IF NOT EXISTS authors(id TEXT PRIMARY KEY, weight REAL);
CREATE TABLE IF NOT EXISTS prefs(one INTEGER PRIMARY KEY CHECK(one = 1), data TEXT);
"""


class Store:
    def __init__(self, path):
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript(SCHEMA)

    def _posts(self, sql, args=()):
        with self.lock:
            posts = [json.loads(r[0]) for r in self.db.execute(sql, args)]
            saved = {r[0] for r in self.db.execute("SELECT id FROM saved")}
        for p in posts:
            p["saved"] = p["id"] in saved
        return posts

    def _put(self, post):
        self.db.execute("INSERT OR REPLACE INTO posts VALUES(?,?,?,?,?)",
                        (post["id"], post["net"], post["ts"], json.dumps(post, ensure_ascii=False), time.time()))

    def add_feed(self, feed, posts):
        with self.lock, self.db:
            for p in posts:
                self._put(p)
                self.db.execute("INSERT OR REPLACE INTO feeds VALUES(?,?,?)", (feed, p["id"], time.time()))
            self.db.execute("DELETE FROM feeds WHERE feed = ? AND id NOT IN (SELECT id FROM feeds WHERE feed = ? ORDER BY seen DESC LIMIT ?)", (feed, feed, KEEP))
            self.db.execute("DELETE FROM posts WHERE seen < ? AND id NOT IN (SELECT id FROM feeds)", (time.time() - 3 * 86400,))

    def add_thread(self, parent, posts):
        main = next((p for p in posts if p["id"] == parent), None) or self.post(parent)
        replies = [p for p in posts if p["id"] != parent and p["is_reply"]
                   and (not main or p["ts"] >= main["ts"]) and (not main or not main["conv"] or p["conv"] == main["conv"])]
        with self.lock, self.db:
            if main:
                self._put({k: v for k, v in main.items() if k != "saved"})
            start = self.db.execute("SELECT COUNT(*) FROM comments WHERE parent = ?", (parent,)).fetchone()[0]
            for i, p in enumerate(replies):
                self._put(p)
                self.db.execute("INSERT OR IGNORE INTO comments VALUES(?,?,?)", (parent, p["id"], start + i))
        return len(replies)

    def post(self, post_id):
        found = self._posts("SELECT data FROM posts WHERE id = ? UNION ALL SELECT data FROM saved WHERE id = ? LIMIT 1", (post_id, post_id))
        return found[0] if found else None

    def comments(self, post_id):
        return self._posts("SELECT p.data FROM comments c JOIN posts p USING(id) WHERE c.parent = ? ORDER BY c.pos", (post_id,))

    def feed(self, feed, ranker="local", limit=300):
        posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = ? ORDER BY p.ts DESC LIMIT ?", (feed, limit))
        if feed != "me":
            return posts
        if ranker == "net":
            with self.lock:
                order = {r[0]: i for i, r in enumerate(self.db.execute("SELECT id FROM feeds WHERE feed = 'me' ORDER BY seen DESC"))}
            return sorted(posts, key=lambda p: order[p["id"]])
        with self.lock:
            weights = dict(self.db.execute("SELECT id, weight FROM authors"))
        now = time.time()
        for p in posts:
            liked = weights.get(f"{p['net']}:{p['user']}", 0)
            p["why"] = "Вы отмечали посты этого автора" if liked > 0 else ""
            p["score"] = min(liked, 5) * 4 - (now - p["ts"]) / 3600
        return sorted(posts, key=lambda p: -p["score"])

    def set_liked(self, post_id, on):
        post = self.post(post_id)
        if not post or post["liked"] == on:
            return
        post["liked"] = on
        post["likes"] = max(0, post["likes"] + (1 if on else -1))
        post.pop("saved", None)
        with self.lock, self.db:
            self._put(post)
            self._learn(post, 1 if on else -1)

    def _learn(self, post, step):
        self.db.execute("INSERT INTO authors VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET weight = MAX(0, weight + ?)",
                        (f"{post['net']}:{post['user']}", max(0, step), step))

    def set_saved(self, post_id, on):
        post = self.post(post_id)
        with self.lock, self.db:
            if not on:
                self.db.execute("DELETE FROM saved WHERE id = ?", (post_id,))
            elif post and not post["saved"]:
                post.pop("saved")
                self.db.execute("INSERT INTO saved VALUES(?,?,?)", (post_id, json.dumps(post, ensure_ascii=False), time.time()))
                self._learn(post, 1)

    def saved(self):
        return self._posts("SELECT data FROM saved ORDER BY at DESC")

    def prefs(self):
        with self.lock:
            row = self.db.execute("SELECT data FROM prefs").fetchone()
        return json.loads(row[0]) if row else {}

    def set_prefs(self, data):
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO prefs VALUES(1, ?)", (json.dumps(data, ensure_ascii=False),))

    def clear(self, net=None):
        """Без net очищает весь кэш, с net убирает посты одной сети. Сохранённое остаётся."""
        with self.lock, self.db:
            like = f"{net}:%" if net else "%"
            for table in ("posts", "feeds", "comments", "authors"):
                self.db.execute(f"DELETE FROM {table} WHERE id LIKE ?", (like,))
