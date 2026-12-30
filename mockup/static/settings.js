// Соцсети. Чтобы новая сеть появилась во всём интерфейсе, добавьте строку сюда.
const NETS = {
  x: { name: "X", limit: 280, color: "#1d5fb8", dark: "#7db2f5" },
  t: { name: "Threads", limit: 500, color: "#b8246a", dark: "#f58bb9" },
};
const NET_IDS = Object.keys(NETS);
document.head.append(Object.assign(document.createElement("style"), { textContent: NET_IDS.map((n) =>
  `.phone .${n} { --net: ${NETS[n].color}; } .phone[data-theme="dark"] .${n} { --net: ${NETS[n].dark}; }`).join("\n") }));

// Все настройки описаны здесь: чтобы добавить пункт, допишите строку в нужный раздел.
// [ключ, название, значение по умолчанию, пояснение, варианты]
const SETTINGS = {
  feed: { title: "Лента", about: "Две ленты, сети, скрытые слова", items: [
    ["startTab", "Открывать первой", "subs", "", { subs: "Подписки", me: "Для меня" }],
    ...NET_IDS.map((n) => [`show_${n}`, `Показывать посты из ${NETS[n].name}`, true]),
    ["ranker", "Кто подбирает «Для меня»", "local", "Приложение подбирает посты на телефоне по вашим лайкам и никуда их не отправляет. X и Threads подбирают по своим данным о вас.", { local: "Приложение", net: "X и Threads" }],
    ["why", "Объяснять, почему пост в «Для меня»", true],
    ["reposts", "Показывать репосты", true],
    ["counts", "Показывать число лайков", true],
    ["muted", "Скрывать посты со словами", "", "Перечислите через запятую", "text"],
  ] },
  media: { title: "Фото и видео", about: "Автозапуск, звук, качество", items: [
    ["autoplay", "Запускать видео сразу", false],
    ["gifs", "Запускать гифки сразу", true],
    ["sound", "Включать звук в видео", false],
    ["quality", "Качество", "auto", "", { auto: "По сети", high: "Высокое", low: "Экономное" }],
  ] },
  translate: { title: "Перевод", about: "Посты и комментарии на вашем языке", items: [
    ["trPosts", "Переводить посты сразу", true],
    ["trComments", "Переводить комментарии сразу", true],
    ["lang", "Язык перевода", "ru", "В макете готов только русский.", { ru: "Как в телефоне", uk: "Украинский", en: "Английский" }],
    ["engine", "Где переводить", "device", "На телефоне текст никуда не уходит. Онлайн точнее, но текст увидит сервис перевода.", { device: "На телефоне", online: "Онлайн" }],
  ] },
  privacy: { title: "Приватность", about: "Слежка, блокировка входа, следы", items: [
    ["noViews", "Не отправлять статистику просмотров", true, "X и Threads не получат от приложения данные о том, на чём вы задержались. Сами запросы к ним они видят."],
    ["cleanLinks", "Убирать метки слежки из ссылок", true],
    ["lock", "Открывать по отпечатку или PIN", false],
    ["hideApp", "Скрывать экран в списке приложений", true],
    ["wipe", "Удалять кэш при выходе", false],
  ] },
  browser: { title: "Браузер", about: "Реклама, трекеры, куки", items: [
    ["openIn", "Открывать ссылки", "app", "", { app: "В приложении", system: "В другом браузере" }],
    ["adblock", "Блокировать рекламу", true],
    ["trackers", "Блокировать трекеры", true, "Работает по принципу Privacy Badger: блокирует тех, кто следит за вами на разных сайтах."],
    ["banners", "Скрывать окна о куки", true],
    ["https", "Только защищённые сайты", true],
    ["forget", "Забывать сайты после закрытия", true],
  ] },
  look: { title: "Внешний вид", about: "Тема, размер текста, анимации", items: [
    ["theme", "Тема", "light", "", { light: "Светлая", dark: "Тёмная" }],
    ["size", "Размер текста", "m", "", { s: "Мелкий", m: "Обычный", l: "Крупный" }],
    ["compact", "Плотная лента", false],
    ["motion", "Анимации", true, "Если в телефоне включено уменьшение движения, анимации отключатся сами."],
  ] },
};
const DEFAULTS = Object.fromEntries(Object.values(SETTINGS).flatMap((s) => s.items.map((i) => [i[0], i[2]])));
const KEY = "mockup-settings";
let prefs = { ...DEFAULTS };
try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* хранилище недоступно */ }
function setPref(key, value) {
  prefs[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* останется до обновления */ }
}
