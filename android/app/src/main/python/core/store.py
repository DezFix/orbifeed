"""Хранилище на телефоне: посты, комментарии, сохранённое, настройки."""
import hashlib
import json
import math
import re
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


PORTION = 40  # сколько постов в «Главном» за один заход
WINDOW = 36 * 3600  # старше этого в «Главное» не берём
FEW = 10  # но меньше стольких постов не показываем, даже если свежих нет
# Чем внимательнее человек к посту, тем больше вес. Лайк, репост и сохранение считаются отдельно, по единице
POINTS = {"shown": 0, "read": 0.3, "open": 0.5, "media": 0.3, "person": 0.4, "reply": 1, "more": 4, "less": -4}


def who(p):
    return p["net"], p["user"].lower()


def same_text(p):
    """Один и тот же текст в разных сетях или у разных авторов считаем одним постом."""
    text = re.sub(r"https?://\S+|\W+", "", p["text"]).lower()
    return text[:80] if len(text) > 30 else ""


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

        # Сколько лайков обычно у автора: без индекса подсчёт читает все посты и на телефоне задерживает ленту
        self.db.execute("CREATE INDEX IF NOT EXISTS posts_author ON posts(net, lower(json_extract(data, '$.user')), json_extract(data, '$.likes'))")
        if "pick" not in {c[1] for c in self.db.execute("PRAGMA table_info(feeds)")}:
            # pick — когда пост попал в «Главное» (0 — не попал, пусто — ещё не решали), why — почему
            self.db.executescript("ALTER TABLE feeds ADD COLUMN pick REAL; ALTER TABLE feeds ADD COLUMN why TEXT DEFAULT '';")
            self.db.executescript("ALTER TABLE authors ADD COLUMN seen REAL DEFAULT 0; ALTER TABLE authors ADD COLUMN at REAL DEFAULT 0;")

    def _posts(self, sql, args=()):
        with self.lock:
            posts = [json.loads(r[0]) for r in self.db.execute(sql, args)]
            saved = {r[0] for r in self.db.execute("SELECT id FROM saved")}
        for p in posts:
            p["saved"] = p["id"] in saved
        return posts

    def _put(self, post):
        # Не каждый ответ сети полный: пустое не должно стирать известные текст и место в разговоре
        if not post["text"] or not post.get("up"):
            row = self.db.execute("SELECT data FROM posts WHERE id = ?", (post["id"],)).fetchone()
            old = json.loads(row[0]) if row else {}
            post = {**post, "text": post["text"] or old.get("text", ""), "up": post.get("up") or old.get("up", "")}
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
                self._learn(post, 1 if on else -1)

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
            taste = self._taste()
            latest = self._round("me")
        for p in posts:
            p["now"] = place[p["id"]][0] == latest
            liked = taste(p) if ranker == "local" else 0
            p["why"] = "Вам интересен этот автор" if liked > 0.2 else ""
            p["lift"] = liked * 15 + 0.5 if liked > 0 else liked * 30  # на сколько мест поднять или опустить внутри своего обновления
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

    # ---------- Что человеку интересно ----------
    def _learn(self, post, step, seen=0):
        """Интерес к автору. Старое постепенно забывается: за месяц вполовину."""
        now, key = time.time(), f"{post['net']}:{post['user']}".lower()
        row = self.db.execute("SELECT weight, seen, at FROM authors WHERE id = ?", (key,)).fetchone() or (0, 0, 0)
        fade = 0.5 ** ((now - row[2]) / (30 * 86400)) if row[2] else 1
        self.db.execute("INSERT OR REPLACE INTO authors(id, weight, seen, at) VALUES(?,?,?,?)", (key, max(-8, min(30, row[0] * fade + step)), row[1] * fade + seen, now))

    def _taste(self):
        """Функция: пост -> интерес к автору от -1 до 1. Много раз показали и ни разу не заинтересовало — чуть ниже нуля."""
        known = {k.lower(): (w, s) for k, w, s in self.db.execute("SELECT id, weight, seen FROM authors")}

        def taste(p):
            weight, seen = known.get(f"{p['net']}:{p['user']}".lower(), (0, 0))
            return max(-1, min(1, weight / (2 + 0.15 * seen) - (0.3 * seen / (seen + 60) if weight <= 0 else 0)))
        return taste

    def signals(self, events):
        """events: пары (что сделал человек, id поста или «x:@имя»). Хранится только на телефоне."""
        with self.lock, self.db:
            for kind, target in events:
                if kind not in POINTS:
                    continue
                net, _, who = target.partition(":@")
                post = {"net": net, "user": who.split("/")[0]} if who else self.post(target)
                if post:
                    self._learn(post, POINTS[kind], seen=kind == "shown")

    def pick(self, left=0, least=0):
        """Отбирает из новых постов «Подписок» те, что стоит показать. Решение не меняется, поэтому лента не прыгает.
        left — сколько сетей ещё загружается: им оставляем место. least — сколько показать, даже если порция уже набрана."""
        now = time.time()
        with self.lock, self.db:
            posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND f.pick IS NULL")
            fresh = [p for p in posts if least or (p["at"] or p["ts"]) > now - WINDOW]
            recent = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND f.pick > ?", (now - 3 * 3600,))
            quota = max(0, PORTION - len(recent)) // (left + 1)
            if not left:
                quota = max(quota, least, min(10, -(-len(fresh) // 5)))  # порция набрана, но самое интересное всё же покажем
            for p, why in self._best(fresh, recent, quota, now):
                self.db.execute("UPDATE feeds SET pick = ?, why = ? WHERE feed = 'subs' AND id = ?", (now, why, p["id"]))
            # Свежего почти нет: лучше показать записи постарше, чем пустую ленту
            lack = 0 if left else FEW - self.db.execute("SELECT COUNT(*) FROM feeds WHERE feed = 'subs' AND pick > 0").fetchone()[0]
            if lack > 0:
                older = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND COALESCE(f.pick, 0) = 0 ORDER BY p.ts DESC LIMIT 60")
                for p, why in self._best(older, [], lack, now):
                    self.db.execute("UPDATE feeds SET pick = ?, why = ? WHERE feed = 'subs' AND id = ?", (now, why, p["id"]))
            if not left:
                self.db.execute("UPDATE feeds SET pick = 0 WHERE feed = 'subs' AND pick IS NULL")

    def _best(self, posts, recent, quota, now):
        taste = self._taste()
        usual = {(n, u): (avg, count) for n, u, avg, count in self.db.execute(
            "SELECT net, lower(json_extract(data, '$.user')), AVG(json_extract(data, '$.likes')), COUNT(*) FROM posts GROUP BY 1, 2")}
        many, rated = {}, []
        for p in posts:
            many[who(p)] = many.get(who(p), 0) + 1
        for p in posts:
            liking, age = taste(p), max(600, now - p["ts"])
            avg, count = usual.get(who(p), (0, 0))
            # У свежего поста лайков ещё мало, поэтому считаем, сколько он наберёт
            above = math.log1p(p["likes"] / (1 - math.exp(-age / 10800))) - math.log1p(avg) if count >= 4 else 0
            score = 2 * liking + 0.5 * max(-1, min(2, above)) + 0.6 / math.sqrt(many[who(p)]) + 0.15 * bool(p["media"]) - 0.4 * p["is_reply"] - 0.2 * bool(p["by"])
            rated.append([score, p, "Вам интересен этот автор" if liking > 0.2 else "Набрал больше обычного" if above > 0.8 else ""])
        rated.sort(key=lambda r: -r[0])
        if len(rated) <= quota:
            return [(p, why) for _, p, why in rated]
        used, texts, out = {}, {same_text(p) for p in recent}, []
        for p in recent:
            used[who(p)] = used.get(who(p), 0) + 1
        while rated and len(out) < quota:
            # Каждый следующий пост того же автора ценится меньше, больше трёх за раз не берём
            i = max(range(len(rated)), key=lambda i: rated[i][0] - 0.7 * used.get(who(rated[i][1]), 0))
            _, p, why = rated.pop(i)
            text = same_text(p)
            if used.get(who(p), 0) >= 3 or (text and text in texts):
                continue
            used[who(p)] = used.get(who(p), 0) + 1
            texts.add(text)
            out.append((p, why))
        return out

    def main(self, limit=300):
        with self.lock:
            known = self.db.execute("SELECT 1 FROM feeds WHERE feed = 'subs' AND pick IS NOT NULL LIMIT 1").fetchone()
        if not known:
            self.pick(left=1)  # первые посты: показываем половину порции, остальное решим, когда загрузятся все сети
        posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND f.pick > 0 ORDER BY p.ts DESC LIMIT ?", (limit,))
        with self.lock:
            why = dict(self.db.execute("SELECT id, why FROM feeds WHERE feed = 'subs' AND pick > 0"))
        for p in posts:
            p["why"] = why.get(p["id"], "")
        return posts

    def rest(self, limit=0):
        """Что в «Главное» не попало за последнее время. limit = 0: только число."""
        sql = "FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND f.pick = 0 AND p.ts > ?"
        since = (int(time.time() - WINDOW),)
        if limit:
            return self._posts(f"SELECT p.data {sql} ORDER BY p.ts DESC LIMIT ?", (*since, limit))
        with self.lock:
            count = self.db.execute(f"SELECT COUNT(*) {sql}", since).fetchone()[0]
        return {"count": count}

    # ---------- Рилсы ----------
    def reels(self, recommended, limit=60):
        """Ролики для вкладки рилсов: рекомендации, которых человек ещё не видел, или ролики из подписок. Адреса видео живут недолго, поэтому старые не показываем."""
        fresh = time.time() - 2 * 86400
        if recommended:
            posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'reels' AND f.pick IS NULL AND p.seen > ? ORDER BY f.round DESC, f.pos LIMIT 300", (fresh,))
        else:
            posts = self._posts("SELECT p.data FROM feeds f JOIN posts p USING(id) WHERE f.feed = 'subs' AND p.net = 'i' AND p.seen > ? ORDER BY p.ts DESC LIMIT 600", (fresh,))
        return [p for p in posts if len(p["media"]) == 1 and p["media"][0]["type"] == "video"][:limit]

    def reels_seen(self, ids):
        with self.lock, self.db:
            self.db.executemany("UPDATE feeds SET pick = ? WHERE feed = 'reels' AND id = ?", [(time.time(), i) for i in ids])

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
                if table != "authors" or net:  # очистка постов не стирает того, что приложение узнало о ваших интересах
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
