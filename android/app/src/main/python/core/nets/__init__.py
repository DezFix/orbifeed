"""Список сетей. Чтобы добавить новую, создайте модуль рядом и допишите его сюда."""
from . import threads, x

NETS = {m.CONFIG["id"]: m for m in (x, threads)}
