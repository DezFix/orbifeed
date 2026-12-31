"""Сети с открытым доступом: вход, загрузка, действия. Экран просит, ядро само обращается к сети и кладёт посты в хранилище."""
import threading
import time

from .net_http import Trouble
from .nets import OPEN


DEPTH = 12 * 3600  # сколько часов ленты загружать сразу


class Session(dict):
    """Данные входа. Хранятся в файлах приложения, экранам не отдаются."""

    def __init__(self, data, saved):
        super().__init__(data)
        self.lock, self.saved = threading.RLock(), saved

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        self.saved(self)

    def update(self, *a, **k):
        super().update(*a, **k)
        self.saved(self)


class Opens:
    def __init__(self, store):
        self.store, self.lock = store, threading.RLock()
        self.sessions = {n: self._session(n, data) for n, data in store.accounts().items() if n in OPEN}
        self.pause, self.cursors, self.locks = {}, {}, {}

    def _session(self, net, data):
        def saved(s):
            with self.lock:
                if self.sessions.get(net) is s:  # после выхода запоздавший ответ не должен вернуть вход
                    self.store.set_account(net, dict(s))
        return Session(data, saved)

    def _enter(self, net, data):
        s = self._session(net, data)
        with self.lock:
            self.sessions[net] = s
            self.store.set_account(net, dict(s))
        self.pause.pop(net, None)
        return s

    def _leave(self, net):
        with self.lock:
            self.store.set_account(net, None)
            self.cursors = {k: v for k, v in self.cursors.items() if not k.startswith(f"{net}:")}
            return self.sessions.pop(net, None)

    def accounts(self):
        """Что знают экраны: без ключей входа."""
        out = {}
        for net in OPEN:
            s = self.sessions.get(net)
            out[net] = {"on": bool(s and s.get("sources", True)), "user": (s or {}).get("user", "")}
            if s and "server" in s:
                out[net].update(server=s["server"], limit=s["limit"])
            if net == "r":
                out[net]["sources"] = [{k: x[k] for k in ("user", "title", "url", "icon", "bad")} for x in (s or {}).get("sources", [])]
        return out

    def run(self, net, action, data):
        """Ответ всегда словарь: ok и, если не вышло, state и text."""
        if action not in ("refresh", "more", "visit", "act", "send", "login", "finish", "logout", "add", "remove"):
            return {"ok": False, "state": "failed", "text": ""}
        until = self.pause.get(net, 0)
        if until > time.time() and action != "logout":
            return {"ok": False, "state": "limited", "until": int(until * 1000), "text": ""}
        try:
            return {"ok": True, **(getattr(self, "_" + action)(net, OPEN[net], data) or {})}
        except Trouble as e:
            if e.state == "limited":
                self.pause[net] = time.time() + min(max(e.wait, 30), 6 * 3600)
                return {"ok": False, "state": "limited", "until": int(self.pause[net] * 1000), "text": ""}
            if e.state == "login" and net in self.sessions:
                self._leave(net)
            return {"ok": False, "state": e.state, "text": e.text}
        except (KeyError, TypeError, ValueError, AttributeError, IndexError) as e:
            # Сеть прислала не то, что описано в её правилах
            return {"ok": False, "state": "failed", "text": "", "error": type(e).__name__}

    def _need(self, net):
        s = self.sessions.get(net)
        if not s:
            raise Trouble("login")
        return s

    # ---------- Вход ----------
    def _login(self, net, module, data):
        got = module.login(data)
        if "open" in got:
            return got  # дальше человек входит на странице сервера
        self._enter(net, got)

    def _finish(self, net, module, data):
        self._enter(net, module.finish(data["url"]))

    def _logout(self, net, module, data):
        s = self._leave(net)
        if s and hasattr(module, "logout"):
            try:
                module.logout(s)  # просим сеть забыть ключ
            except (Trouble, KeyError):
                pass

    def _add(self, net, module, data):
        with self.lock:
            s = self.sessions.get(net) or self._enter(net, {"sources": []})
        source, posts = module.add(s, data["url"])
        self._keep("subs", posts, 0)
        return {"title": source["title"], "count": len(posts)}

    def _remove(self, net, module, data):
        s = self._need(net)
        with s.lock:
            s["sources"] = [x for x in s["sources"] if x["user"] != data["user"]]
        self.store.forget(net, data["user"])

    # ---------- Загрузка ----------
    def _keep(self, feed, posts, round):
        now, new = int(time.time()), 0
        for p in posts:
            old = self.store.post(p["id"])
            new += not self.store.listed(feed, p["id"])
            # Без даты считаем временем поста тот момент, когда его впервые увидели
            p["ts"] = min(p["ts"] or (old["ts"] if old else now), now)
        if posts:
            self.store.add_feed(feed, posts, round)
        return new

    def _refresh(self, net, module, data):
        feed = data["feed"]
        if feed not in module.CONFIG["feeds"]:
            return {"count": 0}
        posts, cursor = module.feed(self._need(net), feed, None)
        new = self._keep(feed, posts, int(data.get("round") or 0))
        # Одна страница бывает короче часа. Догружаем полдня, иначе старые посты потом встанут выше того места, где человек читает
        for _ in range(3):
            if feed != "subs" or not cursor or not posts or new < len(posts) or min(p["at"] or p["ts"] for p in posts) < time.time() - DEPTH:
                break
            page, after = module.feed(self._need(net), feed, cursor)
            new += self._keep(feed, page, 0)
            posts, cursor = posts + page, after
        key = f"{net}:{feed}"
        # Старое место листания годится, пока новые посты смыкаются с уже загруженными
        if feed == "me" or new == len(posts) or not self.store.mark(key):
            self.store.set_mark(key, cursor)
        return {"count": new}

    def _more(self, net, module, data):
        what = data["what"]
        with self.locks.setdefault(f"{net}:{what}", threading.Lock()):
            if ":" in what:
                return self._read(net, module, what, self.cursors.get(what), first=False)
            key = f"{net}:{what}"
            for _ in range(4):  # страницы, которые уже есть на телефоне, пролистываем сразу
                cursor = self.store.mark(key)
                if not cursor or what not in module.CONFIG["feeds"]:
                    return {"count": 0}
                posts, cursor = module.feed(self._need(net), what, cursor)
                new = self._keep(what, posts, 0)
                self.store.set_mark(key, cursor)
                if new:
                    return {"count": new}
        return {"count": 0}

    def _visit(self, net, module, data):
        return self._read(net, module, data["what"], None, first=True)

    def _read(self, net, module, what, cursor, first):
        """what — как у оболочки: «b:номер» пост, «b:@имя/media» человек, «b:!» уведомления, «b:?p:слово» поиск."""
        if not first and not cursor:
            return {"count": 0}
        s, rest = self._need(net), what.partition(":")[2]
        if rest == "!":
            notes, cursor = module.notices(s, cursor)
            count = self.store.add_notices(notes)
        elif rest[:1] == "@":
            user, _, tab = rest[1:].partition("/")
            people, posts, cursor = module.person(s, user, tab, cursor)
            count = self.store.add_person(what, people, posts, whole=first)
        elif rest[:1] == "?":
            people, posts, cursor = module.find(s, rest[1], rest[3:], cursor)
            count = self.store.add_found(what, people, posts)
        elif not hasattr(module, "thread"):
            return {"count": 0}
        else:
            posts, cursor = module.thread(s, rest, cursor)
            if not posts:
                raise Trouble("failed")
            count = self.store.add_thread(what, posts)
        self.cursors[what] = cursor
        return {"count": count}

    # ---------- Действия ----------
    def _act(self, net, module, data):
        kind, target = data["kind"], data["id"].partition(":")[2]
        if kind not in module.CONFIG["can"]:
            raise Trouble("failed")
        module.act(self._need(net), kind, target.removeprefix("@"), bool(data["on"]))

    def _send(self, net, module, data):
        if "send" not in module.CONFIG["can"] or not data["text"].strip():
            raise Trouble("failed")
        module.send(self._need(net), data["text"], data.get("reply", "").partition(":")[2])
