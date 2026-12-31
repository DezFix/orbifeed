"""Список сетей. Чтобы добавить новую, создайте модуль рядом и допишите его сюда.

NETS — сети без открытого доступа: их страницы читает оболочка в скрытом окне.
OPEN — сети, к которым ядро обращается само (opens.py)."""
from . import bluesky, mastodon, rss, threads, x

NETS = {m.CONFIG["id"]: m for m in (x, threads)}
OPEN = {m.CONFIG["id"]: m for m in (bluesky, mastodon, rss)}
