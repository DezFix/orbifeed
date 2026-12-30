"""Проверка экранов на компьютере без Android: выдуманные посты и заглушка вместо оболочки."""
import pathlib
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).parents[1]
sys.path[:0] = [str(ROOT / "android/app/src/main/python"), str(ROOT / "tests")]
from core import server  # noqa: E402
from samples import t_body, thread, tweet, x_body  # noqa: E402

SHIM = """<script nonce="{{ nonce }}">window.calls = []; window.shimOn = {x: false, t: false};
window.Native = new Proxy({}, { get: (_, name) => (...a) => { calls.push([name, ...a]);
  const later = (n, d) => setTimeout(() => onNative(n, d), 200);
  if (name === 'logins') return JSON.stringify(shimOn);
  if (name === 'version') return '0.1.7';
  if (name === 'checkUpdate') later('update', { state: 'ready', version: '0.1.8', percent: 0 });
  if (name === 'installUpdate') later('update', { state: 'loading', version: '0.1.8', percent: 40 });
  if (name === 'report') return 'Версия 0\\n12:00:00 X: попытка 1';
  if (name === 'login') { shimOn = { ...shimOn, [a[0]]: true }; later('logins', shimOn); }
  if (name === 'logout') { shimOn = { ...shimOn, [a[0]]: false }; later('logins', shimOn); }
  if (name === 'refresh') a[1].split(',').forEach((net) => { later('feed', { net, feed: a[0] }); later('status', { net, feed: a[0], state: 'done' }); });
  if (name === 'openPost') later('threadDone', { post: a[0], ok: true });
} });</script>"""

if __name__ == "__main__":
    when = time.strftime("%a %b %d %H:%M:%S +0000 %Y", time.gmtime(time.time() - 600))
    port = server.start(tempfile.mkdtemp(), "dev", 5058)
    server_app_page = ROOT / "android/app/src/main/python/core/web/index.html"
    original = server.render_template

    def with_shim(name, **values):
        page = server_app_page.read_text(encoding="utf-8").replace('<script nonce', SHIM + '<script nonce', 1)
        from flask import render_template_string
        return render_template_string(page, **values)

    server.render_template = with_shim
    long = " ".join(["Длинный пост о прогулке вдоль берега."] * 6)
    reply = tweet("201", "Ответ с <b>тегом</b>", when=when, legacy={"in_reply_to_status_id_str": "101", "conversation_id_str": "101"})
    for name in ("HomeLatestTimeline", "HomeTimeline"):
        server.ingest("x", name, "", "", "", x_body(tweet("101", "Два часа искал ошибку https://news.example/a", when=when), *[tweet(str(i), long, when=when) for i in range(110, 125)]))
    for page in ("/following", "/for_you"):
        server.ingest("t", "", page, "", "", t_body(thread("301", "Кто встретил козу?", taken_at=int(time.time()) - 300)))
    server.ingest("x", "TweetDetail", "", "", "x:101", x_body(tweet("101", "Два часа искал ошибку https://news.example/a", when=when), reply))
    print(f"http://127.0.0.1:{port}/open?key=dev", flush=True)
    while True:
        time.sleep(3600)
