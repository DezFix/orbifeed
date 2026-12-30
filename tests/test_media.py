import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from core import media, server
from core.store import Store

DATA = bytes(range(256)) * 4


class Video(BaseHTTPRequestHandler):
    def do_GET(self):
        start = int((self.headers.get("Range") or "bytes=0-").split("=")[1].split("-")[0])
        self.send_response(206 if self.headers.get("Range") else 200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Content-Length", str(len(DATA) - start))
        self.send_header("Content-Range", f"bytes {start}-{len(DATA) - 1}/{len(DATA)}")
        self.end_headers()
        self.wfile.write(DATA[start:])

    def log_message(self, *args):
        pass


@pytest.fixture
def client(tmp_path):
    server.store = Store(str(tmp_path / "a.db"))
    c = server.create_app("k").test_client()
    c.get("/open?key=k", base_url="http://127.0.0.1")
    return c


def test_player_gets_the_part_it_asked_for(client, monkeypatch):
    source = HTTPServer(("127.0.0.1", 0), Video)
    threading.Thread(target=source.serve_forever, daemon=True).start()
    monkeypatch.setattr(media, "allowed", lambda url: True)
    answer = client.get(f"/media?u=http://127.0.0.1:{source.server_port}/v.mp4", headers={"Range": "bytes=1000-"}, base_url="http://127.0.0.1")
    source.shutdown()
    assert (answer.status_code, answer.data, answer.headers["Content-Range"]) == (206, DATA[1000:], "bytes 1000-1023/1024")


@pytest.mark.parametrize("url", ["http://scontent.cdninstagram.com/v.mp4", "https://evil.example/v.mp4", "https://evilcdninstagram.com/v.mp4", "https://cdninstagram.com.evil.example/", "file:///etc/passwd", ""])
def test_only_known_video_hosts(client, url):
    assert client.get("/media", query_string={"u": url}, base_url="http://127.0.0.1").status_code == 404


def test_known_host():
    assert media.allowed("https://scontent-fra3-1.cdninstagram.com/v.mp4?x=1")
