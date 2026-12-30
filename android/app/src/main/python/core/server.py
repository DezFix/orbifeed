"""Ядро приложения: Flask внутри телефона. Доступен только самому приложению."""
import hmac
import json
import logging
import os
import threading

from flask import Flask, abort, jsonify, make_response, redirect, render_template, request

from .nets import NETS
from .store import Store

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
CSP = ("default-src 'none'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; "
       "media-src https: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")

store = None


def public_nets():
    return {n: {k: m.CONFIG[k] for k in ("name", "limit", "color", "dark")} for n, m in NETS.items()}


def nets_json():
    return json.dumps([m.CONFIG for m in NETS.values()], ensure_ascii=False)


def create_app(key):
    app = Flask(__name__, static_folder=os.path.join(WEB, "static"), template_folder=WEB)
    app.jinja_env.policies["json.dumps_kwargs"] = {"sort_keys": False}  # порядок сетей задаёт core/nets

    @app.before_request
    def guard():
        if request.host.split(":")[0] != "127.0.0.1":
            abort(403)
        given = request.args.get("key") if request.path == "/open" else request.cookies.get("key")
        if not hmac.compare_digest((given or "").encode(), key.encode()):
            abort(403)

    @app.get("/open")
    def open_app():
        answer = redirect("/")
        answer.set_cookie("key", key, httponly=True, samesite="Strict")
        return answer

    @app.get("/")
    def index():
        nonce = os.urandom(12).hex()
        page = make_response(render_template("index.html", boot={"nets": public_nets(), "prefs": store.prefs()}, nonce=nonce))
        page.headers["Content-Security-Policy"] = CSP.format(nonce=nonce)
        page.headers["Cache-Control"] = "no-store"
        return page

    @app.get("/api/feed/<name>")
    def feed(name):
        if name not in ("subs", "me"):
            abort(404)
        return jsonify(store.feed(name, store.prefs().get("ranker", "local")))

    @app.get("/api/post/<post_id>")
    def post(post_id):
        found = store.post(post_id)
        if not found:
            abort(404)
        return jsonify({"post": found, "comments": store.comments(post_id)})

    @app.get("/api/saved")
    def saved():
        return jsonify(store.saved())

    @app.post("/api/save")
    def save():
        store.set_saved(request.json["id"], bool(request.json["on"]))
        return jsonify(ok=True)

    @app.post("/api/liked")
    def liked():
        store.set_liked(request.json["id"], bool(request.json["on"]))
        return jsonify(ok=True)

    @app.post("/api/prefs")
    def prefs():
        store.set_prefs(request.get_json())
        return jsonify(ok=True)

    @app.post("/api/clear")
    def clear():
        store.clear(request.json.get("net"))
        return jsonify(ok=True)

    return app


def ingest(net, url, page, feed, post, body):
    """Принимает ответ страницы от оболочки. Возвращает, сколько постов удалось прочитать."""
    module = NETS[net]
    posts = module.parse(body)
    if not posts:
        return 0
    if post:
        store.add_thread(post, posts)
    else:
        store.add_feed(module.feed_of(url, page, feed), posts)
    return len(posts)


def feed_of(net, url, page, feed):
    return NETS[net].feed_of(url, page, feed)


def post_info(post_id):
    post = store.post(post_id)
    return json.dumps(post, ensure_ascii=False) if post else ""


def start(data_dir, key, port=0):
    from werkzeug.serving import make_server
    global store
    logging.getLogger("werkzeug").setLevel(logging.ERROR)  # адреса с ключом не должны попадать в журнал
    store = Store(os.path.join(data_dir, "feed.db"))
    server = make_server("127.0.0.1", port, create_app(key), threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_port
