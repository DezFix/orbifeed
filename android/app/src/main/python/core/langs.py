"""Языковые файлы для перевода на телефоне. Скачиваются с сервера Mozilla один раз, сами тексты никуда не уходят."""
import gzip
import hashlib
import json
import os
import re
import shutil
import threading
import urllib.request

LIST = "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json"
PARTS = {"model": "model", "lexicalShortlist": "lex", "vocab": "vocab", "srcVocab": "srcvocab", "trgVocab": "trgvocab"}
STATUS = ["Release Android", "Release", "Release Desktop"]
SIZE = ["base-memory", "tiny", "base"]


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "orbifeed"}), timeout=30)


def best(models):
    """Версия для телефона: сначала готовая для Android, потом та, что точнее при умеренном размере."""
    ready = [m for m in models if m.get("releaseStatus") in STATUS and m.get("architecture") in SIZE]
    return min(ready, key=lambda m: (STATUS.index(m["releaseStatus"]), SIZE.index(m["architecture"])), default=None)


class Langs:
    def __init__(self, folder):
        self.folder = folder
        self.lock = threading.Lock()
        self.busy = {}  # пара -> проценты
        self.errors = {}

    def ready(self):
        return sorted(d for d in os.listdir(self.folder) if "." not in d) if os.path.isdir(self.folder) else []

    def path(self, pair, part):
        return os.path.join(self.folder, pair, part) if pair in self.ready() and part in PARTS.values() else None

    def parts(self, pair):
        return sorted(os.listdir(os.path.join(self.folder, pair))) if pair in self.ready() else []

    def state(self):
        return {"ready": {p: self.parts(p) for p in self.ready()}, "busy": dict(self.busy), "errors": dict(self.errors)}

    def get(self, pair):
        if not re.fullmatch(r"[a-z_]{2,8}-[a-z_]{2,8}", pair):
            return
        with self.lock:
            if pair in self.busy or pair in self.ready():
                return
            self.busy[pair] = 0
            self.errors.pop(pair, None)
        threading.Thread(target=self._get, args=(pair,), daemon=True).start()

    def _get(self, pair):
        temp = os.path.join(self.folder, pair + ".part")
        try:
            with fetch(LIST) as answer:
                data = json.load(answer)
            model = best(data["models"].get(pair) or [])
            if not model:
                raise LookupError("такого языка нет")
            shutil.rmtree(temp, ignore_errors=True)
            os.makedirs(temp)
            # Модель весит больше остального, по ней и считаем проценты
            for kind, info in sorted(model["files"].items(), key=lambda f: f[0] == "model"):
                if kind in PARTS:
                    self._file(pair, f"{data['baseUrl']}/{info['path']}", os.path.join(temp, PARTS[kind]), info.get("uncompressedHash"), kind == "model")
            os.rename(temp, os.path.join(self.folder, pair))
        except Exception as error:  # любая причина для пользователя одна: не скачалось
            shutil.rmtree(temp, ignore_errors=True)
            self.errors[pair] = type(error).__name__
        finally:
            self.busy.pop(pair, None)

    def _file(self, pair, url, path, sha, main):
        digest = hashlib.sha256()
        with fetch(url) as answer, open(path, "wb") as out:
            total = int(answer.headers.get("Content-Length") or 0)
            count = Counter(answer)
            with gzip.GzipFile(fileobj=count) as plain:
                while chunk := plain.read(256 * 1024):
                    digest.update(chunk)
                    out.write(chunk)
                    if main and total:
                        self.busy[pair] = min(99, count.done * 100 // total)
        if sha and digest.hexdigest() != sha:
            raise ValueError("файл повреждён")

    def remove(self):
        shutil.rmtree(self.folder, ignore_errors=True)


class Counter:
    def __init__(self, source):
        self.source, self.done = source, 0

    def read(self, size=-1):
        data = self.source.read(size)
        self.done += len(data)
        return data
