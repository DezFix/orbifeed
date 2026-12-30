"""Видео сетей, которые не дают показывать его на чужой странице. Ядро берёт файл само, без кук, и отдаёт плееру кусками."""
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from flask import Response, abort

from .nets import NETS

HOSTS = tuple(h for net in NETS.values() for h in net.CONFIG["media_hosts"])
PASS = ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges")


def allowed(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and f".{parts.hostname or ''}".endswith(HOSTS)


class SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, newurl) if allowed(newurl) else None


opener = urllib.request.build_opener(SameHosts)


def stream(url, wanted):
    if not allowed(url):
        abort(404)
    # Плеер просит файл по частям и без ответа 206 не может ни начать, ни перемотать
    ask = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", **({"Range": wanted} if wanted else {})})
    try:
        source = opener.open(ask, timeout=20)
    except urllib.error.HTTPError as error:
        error.close()
        abort(404 if error.code < 500 else 502)
    except OSError:
        abort(502)
    if not source.headers.get("Content-Type", "").startswith("video/"):
        source.close()
        abort(404)
    answer = Response(iter(lambda: source.read(64 * 1024), b""), source.status, {k: source.headers[k] for k in PASS if source.headers[k]})
    answer.call_on_close(source.close)
    return answer
