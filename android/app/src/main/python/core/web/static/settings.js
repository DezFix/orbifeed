// Сети приходят из Python (core/nets). Интерфейс строится по этому списку.
const NETS = window.BOOT.nets;
const NET_IDS = Object.keys(NETS);
const netCss = NET_IDS.map((n) =>
  `.phone .${n} { --net: ${NETS[n].color}; } .phone[data-theme="dark"] .${n} { --net: ${NETS[n].dark}; }`).join("\n");
document.head.append(Object.assign(document.createElement("style"), { textContent: netCss }));

// [ключ, название, значение по умолчанию, пояснение, варианты]. Строка вместо списка — подзаголовок.
// about — что сейчас выбрано: это видно в списке разделов, не заходя внутрь.
const either = (on, yes, no) => (on ? yes : no);
const SETTINGS = {
  feed: { title: "Лента", icon: "home", about: () => `Сначала «${prefs.startTab === "me" ? "Для меня" : "Подписки"}»${either(prefs.muted.trim(), ", есть скрытые слова", "")}`, items: [
    "Порядок",
    ["startTab", "Открывать первой", "subs", "", { subs: "Подписки", me: "Для меня" }],
    ["pace", "Сколько показывать", "main", "«Главное» отбирает из подписок около 40 постов, которые вам интереснее, остальные открываются кнопкой в конце. «Для меня» показывается порциями. Подсчёт идёт на телефоне.", { main: "Главное", all: "Всё подряд" }],
    ["keepPlace", "Открывать ленту там, где остановились", true],
    ["ranker", "Порядок в «Для меня»", "local", "Приложение поднимает авторов, которых вы лайкаете и сохраняете. Подсчёт идёт на телефоне.", { local: "Приложение", net: "Соцсети" }],
    "Что показывать",
    ...NET_IDS.map((n) => [`show_${n}`, `Посты из ${NETS[n].name}`, true]),
    ["reposts", "Репосты", true],
    ["replies", "Ответы в «Подписках»", true],
    ["counts", "Число лайков", true],
    ["why", "Почему показан этот пост", true],
    "Что скрывать",
    ["muted", "Скрывать посты со словами", "", "Перечислите через запятую", "text"],
  ] },
  media: { title: "Фото и видео", icon: "image", about: () => `Видео ${either(prefs.autoplay, "запускаются сами", "по нажатию")}, гифки ${either(prefs.gifs, "сразу", "по нажатию")}`, items: [
    ["autoplay", "Запускать видео без звука, когда оно на экране", false],
    ["gifs", "Запускать гифки сразу", true],
  ] },
  privacy: { title: "Приватность", icon: "lock", about: () => either(prefs.lock, "Вход по отпечатку или PIN", "Вход без отпечатка") + either(prefs.hideApp, ", экран скрыт", ""), items: [
    ["lock", "Открывать по отпечатку или PIN телефона", false, "При запуске и если вы вернулись больше чем через минуту."],
    ["hideApp", "Скрывать экран в списке приложений", false, "Заодно запрещает снимки экрана в приложении."],
  ] },
  browser: { title: "Браузер", icon: "globe", about: () => either(prefs.adblock, "Реклама и трекеры блокируются", "Блокировка рекламы выключена"), items: [
    ["openIn", "Открывать ссылки", "app", "", { app: "В приложении", system: "В другом браузере" }],
    ["adblock", "Блокировать рекламу и трекеры", true, "По открытым спискам EasyList и EasyPrivacy. Часть рекламы может проходить."],
    ["https", "Только защищённые сайты", true],
    ["forget", "Забывать сайты после закрытия", true],
  ] },
  translate: { title: "Перевод", icon: "translate", about: () => `Язык: ${langName(prefs.lang || PHONE_LANG)}${either(prefs.translateAll, ", переводит сам", ", по нажатию")}`, items: [
    ["lang", "На какой язык переводить", "", "", ["", "ru", "uk", "en", "de", "es", "fr", "it", "pl", "pt", "tr"]],
    ["translateAll", "Показывать всё сразу на моём языке", true, "Лента переводится сама, пока вы листаете."],
    ["langsAny", "Скачивать языки через мобильный интернет", false, "Один язык весит 25–50 МБ. Если выключено, скачиваем только по Wi-Fi."],
  ] },
  updates: { title: "Обновления", icon: "down", about: () => `Сейчас ${Native.version()}${either(prefs.updates, "", ", проверка выключена")}`, items: [
    ["updates", "Проверять обновления", true, "При запуске приложение спрашивает у GitHub номер последней версии. По Wi-Fi скачивает её само, ставите вы. О вас ничего не передаётся, но GitHub видит IP-адрес."],
  ] },
  look: { title: "Внешний вид", icon: "moon", about: () => `${{ auto: "Тема телефона", light: "Светлая тема", dark: "Тёмная тема" }[prefs.theme]}, ${{ s: "мелкий", m: "обычный", l: "крупный" }[prefs.size]} текст`, items: [
    ["theme", "Тема", "dark", "", { dark: "Тёмная", light: "Светлая", auto: "Как в телефоне" }],
    ["size", "Размер текста", "m", "", { s: "Мелкий", m: "Обычный", l: "Крупный" }],
    ["compact", "Плотная лента", false],
    ["motion", "Анимации", true, "Если в телефоне включено уменьшение движения, анимации отключатся сами."],
  ] },
};
const DEFAULTS = { welcomed: false, joined: [], me: {}, postTo: NET_IDS, mutedUsers: [], keepLangs: [], places: {}, ...Object.fromEntries(Object.values(SETTINGS).flatMap((s) => s.items.filter(Array.isArray).map((i) => [i[0], i[2]]))) };
const GROUPS = [["Посты", ["feed", "media", "translate"]], ["Вид и защита", ["look", "privacy", "browser"]]];
let prefs = { ...DEFAULTS, ...window.BOOT.prefs };
// Раньше тема по умолчанию была как в телефоне. Один раз переводим на тёмную, дальше решает человек
if (!prefs.darkFirst && prefs.theme === "auto") prefs.theme = "dark";
prefs.darkFirst = true;
// Тему телефона знает оболочка: сама страница её не видит
let systemDark = !!Native.dark();
const themeNow = () => (prefs.theme === "auto" ? (systemDark ? "dark" : "light") : prefs.theme);
let prefsTimer;
function setPref(key, value) {
  prefs[key] = value;
  Native.setPrefs(JSON.stringify(prefs));
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(() => api("prefs", prefs), 150);
}

// Место в ленте меняется при каждой остановке прокрутки, поэтому записываем его редко и ещё раз, когда приложение сворачивают
let placeSaver;
function savePlaces(places) {
  prefs.places = places;
  placeSaver ||= setTimeout(flushPlaces, 4e3);
}
function flushPlaces() {
  if (!placeSaver) return;
  clearTimeout(placeSaver);
  placeSaver = 0;
  api("prefs", prefs).catch(() => {});
}

async function api(path, body) {
  const r = await fetch(`/api/${path}`, body === undefined ? {} : { method: "POST", keepalive: path === "prefs", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
