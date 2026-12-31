"""Прямые запросы к сетям с открытым доступом. Всё идёт с телефона, без посредников."""
import http.client
import json
import socket
import time
import urllib.error
import urllib.request
import zlib
from datetime import datetime
from urllib.parse import quote, urlencode, urlsplit, urlunsplit

LIMIT = 8 << 20  # больше ответ не читаем: память телефона не бесконечная


class Trouble(Exception):
    """state: login — вход больше не действует, limited — просят подождать, failed — не вышло,
    unsure — запрос ушёл, но ответа нет: повторять нельзя, иначе получится два поста."""

    def __init__(self, state, text="", wait=0, code=0, name=""):
        super().__init__(text or state)
        self.state, self.text, self.wait, self.code, self.name = state, text, wait, code, name


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Ключ входа чужому адресу не отдаём
        if req.has_header("Authorization") or urlsplit(newurl).scheme not in ("http", "https"):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


opener = urllib.request.build_opener(Redirects)


def unpack(raw, kind):
    if kind not in ("gzip", "deflate"):
        return raw
    d = zlib.decompressobj(31 if kind == "gzip" else 15)
    data = d.decompress(raw, LIMIT + 1)
    if len(data) > LIMIT:
        raise Trouble("failed", "Слишком большой ответ")
    return data


def seconds(value):
    """Сколько ждать: число секунд, время UNIX или дата."""
    try:
        n = float(value)
        return max(0, n - time.time()) if n > 1e9 else n
    except (TypeError, ValueError):
        pass
    try:
        return max(0, datetime.fromisoformat(value).timestamp() - time.time())
    except (TypeError, ValueError):
        return 0


def ascii_url(url):
    """Русские адреса и пробелы в пути — в том виде, который понимает сеть."""
    try:
        p = urlsplit(url)
        name = (p.hostname or "").encode("idna").decode()
        if p.scheme not in ("http", "https") or not name or " " in name:
            raise ValueError
        place = f"[{name}]" if ":" in name else name
        return urlunsplit((p.scheme, f"{place}:{p.port}" if p.port else place, quote(p.path, safe="/%:@!$&'()*+,;=~-._"), quote(p.query, safe="/%:@!$&'()*+,;=~-._?[]"), ""))
    except ValueError:
        raise Trouble("failed", "Это не похоже на адрес сайта") from None


def ask(url, *, body=None, form=None, token="", headers=None, method=None, timeout=20):
    """Возвращает (адрес после переходов, заголовки, байты)."""
    url = ascii_url(url)
    head = {"User-Agent": "Orbifeed", "Accept-Encoding": "gzip, deflate", **(headers or {})}
    data = None
    if body is not None:
        data, head["Content-Type"] = json.dumps(body, ensure_ascii=False).encode(), "application/json"
    elif form is not None:
        data, head["Content-Type"] = urlencode(form).encode(), "application/x-www-form-urlencoded"
    if token:
        head["Authorization"] = f"Bearer {token}"
    method = method or ("GET" if data is None else "POST")
    writes = method != "GET"
    if writes and data is None:
        data = b""
    try:
        request = urllib.request.Request(url, data, head, method=method)
        with opener.open(request, timeout=timeout) as r:
            raw = r.read(LIMIT + 1)
            if len(raw) > LIMIT:
                raise Trouble("failed", "Слишком большой ответ")
            return r.url, r.headers, unpack(raw, r.headers.get("Content-Encoding", ""))
    except urllib.error.HTTPError as e:
        with e:
            raise refusal(e, writes) from None
    except (OSError, ValueError, zlib.error, http.client.HTTPException) as e:
        raise Trouble("unsure" if writes and maybe_sent(getattr(e, "reason", e)) else "failed", "Нет ответа. Проверьте интернет") from None


def maybe_sent(reason):
    """Соединения не было вовсе — запрос точно не ушёл. Во всех других случаях уверенности нет."""
    return not isinstance(reason, (socket.gaierror, ConnectionRefusedError))


def refusal(e, writes):
    try:
        said = json.loads(unpack(e.read(200_000), e.headers.get("Content-Encoding", "")))
    except (OSError, ValueError, zlib.error, http.client.HTTPException, Trouble):
        said = {}
    said = said if isinstance(said, dict) else {}
    name, text = str(said.get("error") or ""), str(said.get("message") or said.get("error_description") or said.get("error") or "")
    if e.code == 429:
        wait = seconds(e.headers.get("Retry-After")) or seconds(e.headers.get("ratelimit-reset")) or seconds(e.headers.get("X-RateLimit-Reset"))
        return Trouble("limited", text, wait or 900, 429, name)
    if e.code >= 500 and writes:
        return Trouble("unsure", text, 0, e.code, name)
    return Trouble("login" if e.code == 401 else "failed", text, 0, e.code, name)


def ask_json(url, params=None, extra=None, **more):
    if params:
        query = urlencode({k: v for k, v in params.items() if v not in (None, "")}, doseq=True)
        url += f"?{query}" if query else ""
    raw = ask(url, headers={"Accept": "application/json", **(extra or {})}, **more)[2]
    try:
        return json.loads(raw) if raw.strip() else {}
    except ValueError:
        raise Trouble("failed", "Непонятный ответ") from None
