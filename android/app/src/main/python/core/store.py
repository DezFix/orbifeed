"""Хранилище на телефоне: посты, комментарии, сохранённое, настройки."""
import hashlib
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
CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, data TEXT, seen REAL);
CREATE TABLE IF NOT EXISTS found(parent TEXT, id TEXT, data TEXT, seen REAL, PRIMARY KEY(parent, id));
CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, ts INTEGER, data TEXT);
CREATE TABLE IF NOT EXISTS texts(id TEXT PRIMARY KEY, data TEXT, seen REAL);
CREATE TABLE IF NOT EXISTS accounts(net TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS marks(id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS prefs(one INTEGER PRIMARY KEY CHECK(one = 1), data TEXT);
"""


class Store:
    def __init__(self, path):
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        # Журнал вместо полной перезаписи: каждая запись стоит дешевле. Данные всё равно можно загрузить снова
        self.db.execute("PRAGMA journal_mode = WAL")
        self.db.execute("PRAGMA synchronous = NORMAL")
        self.db.executescript(SCHEMA)
        # round — какое это обновление ленты, pos — место внутри него
        if "round" not in {c[1] for c in self.db.execute("PRAGMA table_info(feeds)")}:
            self.db.executescript("ALTER TABLE feeds ADD COLUMN round INTEGER DEFAULT 0; ALTER TABLE feeds ADD COLUMN pos INTEGER DEFAULT 0;")
        self.cleaned = {}  # лента -> когда убирали старое
        self.rounds = {}  # лента -> последнее обновление, даже если нового оно не принесло

    def _posts(self, sql, args=()):
        with self.lock:
            posts = [json.loads(r[0]) for r in self.db.execute(sql, args)]
            saved = {r[0] for r in self.db.execute("SELECT id FROM saved")}
        for p in posts:
            p["saved"] = p["id"] in saved
        return posts

    def _put(self, post):
        self.db.execute("INSERT OR REPLACE INTO posts VALUES(?,?,?,?,?)",
                        (post["id"], post["net"], post.get("at") or post["ts"], json.dumps(post, ensure_ascii=False), time.time()))

    def add_feed(self, feed, posts, round=0):
        """Уже показанный пост остаётся на своём месте, новый встаёт в текущее обновление."""
        with self.lock, self.db:
            round = self.rounds[feed] = max(round, self._round(feed))
            counts = {}
            for p in posts:
                self._put(p)
                if p["net"] not in counts:
                    counts[p["net"]] = self.db.execute("SELECT COUNT(*) FROM feeds WHERE feed = ? AND round = ? AND id LIKE ?", (feed, round, p["net"] + ":%")).fetchone()[0]
                pos = counts[p["net"]]
                counts[p["net"]] += not self.db.execute("SELECT 1 FROM feeds WHERE feed = ? AND id = ?", (feed, p["id"])).fetchone()
                self.db.execute("INSERT INTO feeds(feed, id, seen, round, pos) VALUES(?,?,?,?,?) ON CONFLICT(feed, id) DO UPDATE SET seen = excluded.seen",
                                (feed, p["id"], time.time(), round, pos))
            if time.time() - self.cleaned.get(feed, 0) < 600:
                return
            self.cleaned[feed] = time.time()
            self.db.execute("DELETE FROM texts WHERE id NOT IN (SELECT id FROM texts ORDER BY seen DESC LIMIT 4000)")
            self.db.execute("DELETE FROM feeds WHERE feed = ? AND id NOT IN (SELECT id FROM feeds WHERE feed = ? ORDER BY seen DESC LIMIT ?)", (feed, feed, KEEP))
            self.db.execute("DELETE FROM posts WHERE seen < ? AND id NOT IN (SELECT id FROM feeds)", (time.time() - 3 * 86400,))
            self.db.execute("DELETE FROM comments WHERE id NOT IN (SELECT id FROM posts)")
            self.db.execute("DELETE FROM people WHERE seen < ?", (time.time() - 30 * 86400,))

    def _round(self, feed):
        return self.rounds.get(feed) or self.db.execute("SELECT COALESCE(MAX(round), 0) FROM feeds WHERE feed = ?", (feed,)).fetchone()[0]

    def add_thread(self, parent, posts):
        main = next((p for p in posts if p["id"] == parent), None) or self.post(parent)
        if main and main["conv"]:
            # Вместе с ответами берём и посты выше по разговору, чтобы было видно, на что отвечали
            replies = [p for p in posts if p["id"] != parent and p["conv"] == main["conv"]]
        else:
            replies = [p for p in posts if p["id"] != parent and p["is_reply"] and (not main or p["ts"] >= main["ts"])]
        with self.lock, self.db:
            if main:
                self._put({k: v for k, v in main.items() if k != "saved"})
            start = self.db.execute("SELECT COUNT(*) FROM comments WHERE parent = ?", (parent,)).fetchone()[0]
            for i, p in enumerate(replies):
                self._put(p)
                self.db.execute("INSERT OR IGNORE INTO comments VALUES(?,?,?)", (parent, p["id"], start + i))
        return len(replies)

    def add_person(self, page, people, posts, whole=False):
        """Страница человека («x:@имя») или её вкладка («x:@имя/media»): он сам и его посты. Чужое, что сеть подмешала, пропускаем."""
        page = page.lower()
        key, _, tab = page.partition("/")
        user = key.split("@", 1)[1]
        others = [p for p in people if p["id"].lower() != key] if tab == "following" else []
        same = [p for p in people if p["id"].lower() == key]
        own = [] if tab == "following" else [p for p in posts if p["user"].lower() == user or p["by"] or tab == "reposts"]
        with self.lock, self.db:
            for p in same:
                row = self.db.execute("SELECT data FROM people WHERE id = ?", (key,)).fetchone()
                # Не каждый ответ сети полный: пустое поле не должно стирать известное
                known = {k: v for k, v in p.items() if v not in ("", None, [])}
                p = {**p, **(json.loads(row[0]) if row else {}), **known}
                self.db.execute("INSERT OR REPLACE INTO people VALUES(?,?,?)", (key, json.dumps(p, ensure_ascii=False), time.time()))
            for p in own:
                self._put(p)
                self.db.execute("INSERT OR IGNORE INTO comments VALUES(?,?,?)", (page, p["id"], p["at"] or p["ts"]))
            if whole and tab == "following":  # список пришёл целиком: от кого отписались, того в нём уже нет
                self.db.execute("DELETE FROM found WHERE parent = ?", (page,))
            for p in others:
                self.db.execute("INSERT OR REPLACE INTO found VALUES(?,?,?,?)", (page, p["id"].lower(), json.dumps(p, ensure_ascii=False), time.time()))
        return len(same) + len(own) + len(others)

    def follows(self, net, user):
        """На кого подписан сам человек. Если сеть список не показала, берём авторов из «Подписок» (guess)."""
        key = f"{net}:@{user}".lower()
        with self.lock:
            row = self.db.execute("SELECT data FROM people WHERE id = ?", (key,)).fetchone()
            people = [json.loads(r[0]) for r in self.db.execute("SELECT data FROM found WHERE parent = ? ORDER BY seen", (f"{key}/following",))]
        guess = not people
        if guess:
            seen = {}
            for p in self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND p.net = ? ORDER BY p.ts DESC", (net,)):
                if not p["by"] and p["user"].lower() != user.lower():
                    seen.setdefault(p["user"].lower(), {"id": f"{net}:@{p['user']}", "net": net, "user": p["user"], "name": p["name"], "avatar": p["avatar"], "about": "", "followers": None})
            people = list(seen.values())
        return {"person": json.loads(row[0]) if row else None, "people": people, "guess": guess}

    def person(self, page):
        page = page.lower()
        key, _, tab = page.partition("/")
        with self.lock:
            row = self.db.execute("SELECT data FROM people WHERE id = ?", (key,)).fetchone()
            listed = {r[0] for r in self.db.execute("SELECT id FROM comments WHERE parent = ?", (page,))}
        person = json.loads(row[0]) if row else None
        # Посты с его страницы и те, что раньше встретились в ленте: они видны сразу, ещё до загрузки
        net, user = key.split(":@", 1)
        posts = self._posts("""SELECT p.data FROM posts p LEFT JOIN comments c ON c.id = p.id AND c.parent = ?
            WHERE c.id IS NOT NULL OR (p.net = ? AND lower(json_extract(p.data, '$.user')) = ?)
            ORDER BY COALESCE(c.pos, json_extract(p.data, '$.ts')) DESC LIMIT 1000""", (page, net, user))
        fits = {"": lambda p: not p["is_reply"], "replies": lambda p: p["is_reply"], "media": lambda p: p["media"]}.get(tab, lambda p: False)
        posts = [p for p in posts if p["id"] in listed or fits(p)]
        pinned = set((person or {}).get("pinned") or [])
        for p in posts:
            p["pin"] = not tab and p["id"] in listed and (p["id"] in pinned or bool(p.get("pinned")))
            if p["user"].lower() == user:
                p["by"] = ""  # его собственный пост, кто-то другой лишь поделился им
        return {"person": person, "posts": sorted(posts, key=lambda p: not p["pin"])}

    def add_found(self, query, people, posts):
        """Поиск. query вида «x:?u:слово» (люди) или «x:?p:слово» (посты)."""
        if "?u:" in query:
            # Threads в поиске присылает посты: показываем их авторов
            seen = {p["id"].lower(): p for p in [*({"id": f"{p['net']}:@{p['user']}", "net": p["net"], "user": p["user"], "name": p["name"],
                                                    "avatar": p["avatar"], "about": "", "followers": None} for p in posts), *people]}
            people, posts = list(seen.values()), []
        else:
            people = []
        with self.lock, self.db:
            self.db.execute("DELETE FROM found WHERE seen < ? AND parent LIKE '%:?%'", (time.time() - 86400,))  # списки подписок остаются
            for p in people:
                self.db.execute("INSERT OR REPLACE INTO found VALUES(?,?,?,?)", (query, p["id"].lower(), json.dumps(p, ensure_ascii=False), time.time()))
            start = self.db.execute("SELECT COUNT(*) FROM comments WHERE parent = ?", (query,)).fetchone()[0]
            for i, p in enumerate(posts):
                self._put(p)
                self.db.execute("INSERT OR IGNORE INTO comments VALUES(?,?,?)", (query, p["id"], start + i))
        return len(people) + len(posts)

    def found(self, query):
        with self.lock:
            people = [json.loads(r[0]) for r in self.db.execute("SELECT data FROM found WHERE parent = ? ORDER BY seen", (query,))]
        return {"people": people, "posts": self.comments(query)}

    def set_following(self, person_id, on):
        if not on:
            with self.lock, self.db:
                self.db.execute("DELETE FROM found WHERE id = ? AND parent LIKE '%/following'", (person_id.lower(),))
        person = self.person(person_id)["person"]
        if person and person["following"] != on:
            person["following"] = on
            person["followers"] = max(0, person["followers"] + (1 if on else -1))
            with self.lock, self.db:
                self.db.execute("UPDATE people SET data = ? WHERE id = ?", (json.dumps(person, ensure_ascii=False), person_id.lower()))

    def add_notices(self, notices):
        with self.lock, self.db:
            for n in notices:
                if n["post"] and (n["post"]["text"] or n["post"]["media"]):  # Threads присылает в уведомлении пост без текста
                    self._put(n["post"])
                self.db.execute("INSERT OR REPLACE INTO notices VALUES(?,?,?)", (n["id"], n["ts"], json.dumps(n, ensure_ascii=False)))
            self.db.execute("DELETE FROM notices WHERE id NOT IN (SELECT id FROM notices ORDER BY ts DESC LIMIT 300)")
        return len(notices)

    def notices(self):
        with self.lock:
            return [json.loads(r[0]) for r in self.db.execute("SELECT data FROM notices ORDER BY ts DESC LIMIT 100")]

    def set_reposted(self, post_id, on):
        post = self.post(post_id)
        if post and post["reposted"] != on:
            post.pop("saved", None)
            post.update(reposted=on, reposts=max(0, post["reposts"] + (1 if on else -1)))
            with self.lock, self.db:
                self._put(post)

    def post(self, post_id):
        found = self._posts("SELECT data FROM posts WHERE id = ? UNION ALL SELECT data FROM saved WHERE id = ? LIMIT 1", (post_id, post_id))
        return found[0] if found else None

    def comments(self, post_id):
        return self._posts("SELECT p.data FROM comments c JOIN posts p USING(id) WHERE c.parent = ? ORDER BY c.pos", (post_id,))

    def feed(self, feed, ranker="local", limit=300):
        if feed != "me":
            return self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = ? ORDER BY p.ts DESC LIMIT ?", (feed, limit))
        # Рекомендации бывают вчерашними, поэтому сверху не самые молодые посты, а те, что принесло последнее обновление
        posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'me' ORDER BY f.round DESC, f.pos, CASE WHEN f.round THEN f.seen ELSE -f.seen END LIMIT ?", (limit,))
        with self.lock:
            place = {r[0]: (r[1], r[2]) for r in self.db.execute("SELECT id, round, pos FROM feeds WHERE feed = 'me'")}
            weights = dict(self.db.execute("SELECT id, weight FROM authors"))
            latest = self._round("me")
        for p in posts:
            p["now"] = place[p["id"]][0] == latest
            liked = weights.get(f"{p['net']}:{p['user']}", 0) if ranker == "local" else 0
            p["why"] = "Вы отмечали посты этого автора" if liked > 0 else ""
            p["lift"] = (min(liked, 5) * 3 + 0.5) if liked > 0 else 0  # на сколько мест поднять внутри своего обновления
        posts.sort(key=lambda p: (-place[p["id"]][0], place[p["id"]][1] - p.pop("lift")))
        return posts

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

    def text(self, source, target, text, done=None):
        """Готовый перевод. С done запоминает его, без done ищет."""
        key = hashlib.sha1(f"{source}-{target}:{text}".encode()).hexdigest()
        with self.lock, self.db:
            if done is not None:
                self.db.execute("INSERT OR REPLACE INTO texts VALUES(?,?,?)", (key, done, time.time()))
                return done
            row = self.db.execute("SELECT data FROM texts WHERE id = ?", (key,)).fetchone()
        return row[0] if row else None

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
            for table in ("posts", "feeds", "comments", "authors", "people", "notices", "marks"):
                self.db.execute(f"DELETE FROM {table} WHERE id LIKE ?", (like,))
            self.db.execute("DELETE FROM found WHERE parent LIKE ?", (like,))
            self.db.execute("DELETE FROM texts")  # в переводах тоже тексты постов

    # ---------- Сети с открытым доступом ----------
    def accounts(self):
        """Ключи входа. Наружу их отдаёт только opens.py и только самой сети."""
        with self.lock:
            return {net: json.loads(data) for net, data in self.db.execute("SELECT net, data FROM accounts")}

    def set_account(self, net, data):
        with self.lock, self.db:
            if data is None:
                self.db.execute("DELETE FROM accounts WHERE net = ?", (net,))
            else:
                self.db.execute("INSERT OR REPLACE INTO accounts VALUES(?,?)", (net, json.dumps(data, ensure_ascii=False)))

    def mark(self, key):
        """Докуда долистали ленту."""
        with self.lock:
            row = self.db.execute("SELECT data FROM marks WHERE id = ?", (key,)).fetchone()
        return row[0] if row else None

    def set_mark(self, key, value):
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO marks VALUES(?,?)", (key, value)) if value else self.db.execute("DELETE FROM marks WHERE id = ?", (key,))

    def listed(self, feed, post_id):
        with self.lock:
            return bool(self.db.execute("SELECT 1 FROM feeds WHERE feed = ? AND id = ?", (feed, post_id)).fetchone())

    def forget(self, net, user):
        """Убрать один источник вместе с его постами. Сохранённое остаётся."""
        with self.lock, self.db:
            ids = [r[0] for r in self.db.execute("SELECT id FROM posts WHERE net = ? AND json_extract(data, '$.user') = ?", (net, user))]
            for table in ("feeds", "comments", "posts"):
                self.db.executemany(f"DELETE FROM {table} WHERE id = ?", [(i,) for i in ids])
            self.db.execute("DELETE FROM people WHERE id = ?", (f"{net}:@{user}".lower(),))
