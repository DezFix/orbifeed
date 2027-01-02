"""Ядро приложения: Flask внутри телефона. Доступен только самому приложению."""
import hmac
import json
import logging
import mimetypes
import os
import re
import threading

from flask import Flask, abort, jsonify, make_response, redirect, render_template, request, send_file

from . import media
from .langs import Langs
from .nets import NETS, OPEN
from .opens import Opens
from .store import Store

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
CSP = ("default-src 'none'; script-src 'self' 'nonce-{nonce}' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; "
       "media-src 'self' https: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")

# На Android нет системного списка типов файлов
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/webp", ".webp")

store = None
langs = None
opens = None
# Чего нет в описании сети со скрытой страницей
WHOLE = {"feeds": [], "can": [], "login": "", "why": ""}


def public_nets():
    keys = ("name", "limit", "color", "dark", "sites", "post_link", "person_link", "profile", "tabs", "short_codes", "own_notices", "media_hosts", "names")
    pages = {n: {**{k: m.CONFIG[k] for k in keys}, **WHOLE, "feeds": list(m.CONFIG["feeds"]), "can": m.CONFIG["can"], "open": False, "finds_me": bool(m.CONFIG["me_url"])} for n, m in NETS.items()}
    return {**pages, **{n: {**{k: m.CONFIG[k] for k in (*keys, *WHOLE)}, "open": True, "finds_me": False} for n, m in OPEN.items()}}


def nets_json():
    """Только сети, чьи страницы открывает оболочка."""
    return json.dumps([m.CONFIG for m in NETS.values()], ensure_ascii=False)


def create_app(key):
    app = Flask(__name__, static_folder=os.path.join(WEB, "static"), template_folder=WEB)
    app.jinja_env.policies["json.dumps_kwargs"] = {"sort_keys": False}  # порядок сетей задаёт core/nets

    app.json.sort_keys = app.json.ensure_ascii = False  # короче и быстрее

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
        page = make_response(render_template("index.html", boot={"nets": public_nets(), "prefs": store.prefs(), "accounts": opens.accounts()}, nonce=nonce))
        page.headers["Content-Security-Policy"] = CSP.format(nonce=nonce)
        page.headers["Cache-Control"] = "no-store"
        return page

    @app.get("/api/feed/<name>")
    def feed(name):
        if name not in ("subs", "me"):
            abort(404)
        n = min(request.args.get("n", 300, type=int), 1500)
        if name == "subs" and "part" in request.args:
            return jsonify(store.main(n) if request.args["part"] == "main" else store.rest(n))
        return jsonify(store.feed(name, store.prefs().get("ranker", "local"), n))

    @app.get("/api/reels/<kind>")
    def reels(kind):
        return jsonify(store.reels(kind == "me"))

    @app.post("/api/reels/seen")
    def reels_seen():
        store.reels_seen(request.json["ids"])
        return jsonify(ok=True)

    @app.route("/api/rest", methods=["GET", "POST"])
    def rest():
        if request.method == "POST":
            store.pick(int(request.json.get("left", 0)), int(request.json.get("least", 0)))
        return jsonify(store.rest())

    @app.post("/api/signals")
    def signals():
        store.signals(request.json["events"])
        return jsonify(ok=True)

    @app.post("/api/net/<net>/<action>")
    def net_action(net, action):
        if net not in OPEN:
            abort(404)
        return jsonify({**opens.run(net, action, request.get_json()), "accounts": opens.accounts()})

    @app.get("/api/post/<path:post_id>")
    def post(post_id):
        return jsonify({"post": store.post(post_id), "comments": store.comments(post_id)})

    @app.get("/api/person/<path:person_id>")
    def person(person_id):
        return jsonify(store.person(person_id))

    @app.get("/api/follows/<net>")
    def follows(net):
        if net not in NETS and net not in OPEN:
            abort(404)
        return jsonify(store.follows(net, request.args.get("user", "")))

    @app.get("/media")
    def video():
        return media.stream(request.args.get("u", ""), request.headers.get("Range"))

    @app.get("/api/found")
    def found():
        return jsonify(store.found(request.args.get("q", "")))

    @app.post("/api/followed")
    def followed():
        store.set_following(request.json["id"], bool(request.json["on"]))
        return jsonify(ok=True)

    @app.get("/api/notices")
    def notices():
        return jsonify(store.notices())

    @app.post("/api/reposted")
    def reposted():
        store.set_reposted(request.json["id"], bool(request.json["on"]))
        return jsonify(ok=True)

    @app.route("/api/langs", methods=["GET", "POST", "DELETE"])
    def languages():
        if request.method == "DELETE":
            langs.remove()
        elif request.method == "POST":
            langs.get(request.json["pair"])
        return jsonify(langs.state())

    @app.get("/api/langs/<pair>/<part>")
    def language_file(pair, part):
        path = langs.path(pair, part)
        return send_file(path, mimetype="application/octet-stream") if path else abort(404)

    @app.post("/api/texts")
    def texts():
        t = request.json
        return jsonify(done=store.text(t["from"], t["to"], t["text"], t.get("done")))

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


def ingest(net, url, page, feed, post, body, round=0):
    """Принимает ответ страницы от оболочки. Возвращает, сколько постов удалось прочитать."""
    module = NETS[net]
    # post говорит, что открыто на скрытой странице: «x:123» пост, «x:@имя» или «x:@имя/replies» человек и его вкладка, «x:!» уведомления, «x:?p:слово» поиск, пусто — лента
    what = post.partition(":")[2][:1]
    if what == "!":
        return store.add_notices(module.notices(body))
    if what == "@":
        return store.add_person(post, module.people(body, listed="following" in url.partition("?")[0].lower()), module.parse(body, every=True))
    if what == "?":
        return store.add_found(post, module.people(body), module.parse(body))
    posts = module.parse(body, every=bool(post))
    if not posts:
        return 0
    if post:
        if hasattr(module, "placed"):
            module.placed(url, posts)
        store.add_thread(post, posts)
    else:
        name = module.feed_of(url, page, feed)
        if not name:
            return 0
        if name == "subs":
            posts = [p for p in posts if not p.get("rec")]  # «вам может понравиться» среди подписок не нужно
        store.add_feed(name, posts, round)
    return len(posts)


def who(net, body):
    """Ответ сети «кто вошёл»: возвращает имя и запоминает профиль, если он там есть."""
    name = NETS[net].me(body)
    if not re.fullmatch(r"\w{1,30}", name):
        return ""
    store.add_person(f"{net}:@{name}", NETS[net].people(body), [])
    return name


def feed_of(net, url, page, feed):
    return NETS[net].feed_of(url, page, feed)


def post_info(post_id):
    post = store.post(post_id)
    return json.dumps(post, ensure_ascii=False) if post else ""


def start(data_dir, key, port=0):
    from werkzeug.serving import make_server
    global store, langs, opens
    logging.getLogger("werkzeug").setLevel(logging.ERROR)  # адреса с ключом не должны попадать в журнал
    store = Store(os.path.join(data_dir, "feed.db"))
    opens = Opens(store)
    langs = Langs(os.path.join(data_dir, "langs"))
    server = make_server("127.0.0.1", port, create_app(key), threaded=True)
    # Число — как часто сервер просыпается сам. На запросы он отвечает сразу, а обычные полсекунды мешали бы телефону спать
    threading.Thread(target=server.serve_forever, args=(3600,), daemon=True).start()
    return server.server_port
