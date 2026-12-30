"""МАКЕТ телефонного приложения X + Threads. Все данные выдуманы, запросов к сетям нет."""
from flask import Flask, render_template

app = Flask(__name__)


def c(name, text, likes, lang=None, tr=None):
    return {"name": name, "text": text, "likes": likes, "lang": lang, "tr": tr}


# net: "x" | "t"; feeds: "subs" (подписки) и/или "me" (для меня)
# why: почему пост попал в «Для меня»; tr: перевод; media: вложение
POSTS = [
    {"id": 1, "net": "x", "feeds": ["subs"], "name": "Марина Лукьянова", "user": "m_lukyanova", "mins": 3,
     "text": "Перенесли релиз на четверг. Зато впервые за год в списке багов меньше десяти строк.",
     "likes": 48, "reposts": 5, "replies": 2,
     "comments": [c("Илья Корнев", "Меньше десяти, потому что остальные перенесли в другой список?", 14),
                  c("Нина Орлова", "Четверг лучше пятницы, поздравляю.", 6)]},
    {"id": 2, "net": "t", "feeds": ["subs", "me"], "why": "Вы часто читаете посты о выпечке",
     "name": "Тимур Асланов", "user": "timur.bakes", "mins": 8,
     "text": "Третий день кормлю закваску, и сегодня вышел первый хлеб. Корка хрустит, середина чуть сыровата.",
     "likes": 213, "reposts": 9, "replies": 3,
     "media": {"type": "photos", "scenes": ["bread", "jar"], "alt": "Круглый хлеб и банка с закваской"},
     "comments": [c("Ольга Верес", "А какой мукой кормите?", 8),
                  c("Lena Hofer", "Try ten more minutes with the lid off.", 21, "английского", "Попробуйте ещё десять минут без крышки."),
                  c("Саша Ким", "Сыроватая середина съедается первой, проверено.", 17)]},
    {"id": 3, "net": "x", "feeds": ["me"], "why": "Вам нравятся посты о природе",
     "name": "Coast Diary", "user": "coastdiary_demo", "mins": 12,
     "text": "Forty seconds of nothing but waves. You looked like you needed it.",
     "lang": "английского", "tr": "Сорок секунд одних только волн. Кажется, вам это было нужно.",
     "likes": 3120, "reposts": 540, "replies": 2,
     "media": {"type": "video", "scenes": ["coast"], "length": "0:40", "alt": "Волны у берега"},
     "comments": [c("Mateo Ruiz", "Lo he visto cinco veces seguidas.", 44, "испанского", "Посмотрел пять раз подряд."),
                  c("Марина Лукьянова", "Поставлю на повтор до четверга.", 12)]},
    {"id": 4, "net": "t", "feeds": ["subs"], "name": "Саша Ким", "user": "sasha.walks", "mins": 19,
     "text": "Прошли 18 километров и встретили одну очень уверенную в себе козу. Вот она.",
     "likes": 402, "reposts": 22, "replies": 1,
     "media": {"type": "gif", "scenes": ["goat"], "alt": "Коза кивает"},
     "comments": [c("Тимур Асланов", "Она явно знает дорогу лучше вас.", 38)]},
    {"id": 5, "net": "x", "feeds": ["subs", "me"], "why": "Вы открывали ссылки о городе",
     "name": "Городские заметки", "user": "citynotes_demo", "mins": 27,
     "text": "Почему трамваи возвращаются в города, где их убрали полвека назад. Большой разбор с картами.",
     "likes": 156, "reposts": 40, "replies": 1,
     "media": {"type": "link", "scenes": ["tram"], "host": "citynotes.example",
               "title": "Трамвай возвращается", "alt": "Трамвай на улице"},
     "comments": [c("Нина Орлова", "Прочитала до конца, карты отличные.", 9)]},
    {"id": 6, "net": "t", "feeds": ["me"], "why": "Вы отвечали на посты о книгах",
     "name": "Ольга Верес", "user": "olga.veres", "mins": 41,
     "text": "Что вы делаете с книгой, которая не пошла?",
     "likes": 97, "reposts": 4, "replies": 1,
     "media": {"type": "poll", "options": [["Бросаю сразу", 46], ["Даю ещё 50 страниц", 38], ["Дочитываю из упрямства", 16]]},
     "comments": [c("Илья Корнев", "Ставлю на полку, чтобы она чувствовала вину.", 61)]},
    {"id": 7, "net": "x", "feeds": ["subs"], "repost": "Нина Орлова",
     "name": "Илья Корнев", "user": "ikornev_dev", "mins": 55,
     "text": "Два часа искал ошибку в коде. Ошибка была в том, что я запускал вчерашнюю версию.",
     "likes": 1240, "reposts": 164, "replies": 1,
     "media": {"type": "quote", "name": "Марина Лукьянова", "text": "Напоминаю: сначала сохранить, потом проверять."},
     "comments": [c("Марина Лукьянова", "Я же говорила.", 230)]},
]

NOTICES = [
    {"net": "t", "who": "Ольга Верес", "what": "отвечает на ваш пост", "text": "А какой мукой кормите?", "mins": 6},
    {"net": "x", "who": "Илья Корнев", "what": "делает репост вашего поста", "text": "", "mins": 19},
    {"net": "x", "who": "Нина Орлова", "what": "подписывается на вас", "text": "", "mins": 47},
    {"net": "t", "who": "Саша Ким", "what": "ставит лайк вашему посту", "text": "", "mins": 95},
]

# mode: "block" | "nocookie" | "allow", как три положения в Privacy Badger
TRACKERS = [
    {"host": "ads.example", "kind": "ad", "what": "Реклама", "mode": "block"},
    {"host": "banner.example", "kind": "ad", "what": "Реклама", "mode": "block"},
    {"host": "metrics.example", "kind": "track", "what": "Слежка между сайтами", "mode": "block"},
    {"host": "pixel.example", "kind": "track", "what": "Слежка между сайтами", "mode": "block"},
    {"host": "fonts.example", "kind": "track", "what": "Шрифты, нужны странице", "mode": "nocookie"},
]


@app.get("/")
def index():
    return render_template("index.html", data={"posts": POSTS, "notices": NOTICES, "trackers": TRACKERS})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5057)
