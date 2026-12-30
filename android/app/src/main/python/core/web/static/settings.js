// Сети приходят из Python (core/nets). Интерфейс строится по этому списку.
const NETS = window.BOOT.nets;
const NET_IDS = Object.keys(NETS);
const netCss = NET_IDS.map((n) =>
  `.phone .${n} { --net: ${NETS[n].color}; } .phone[data-theme="dark"] .${n} { --net: ${NETS[n].dark}; }`).join("\n");
document.head.append(Object.assign(document.createElement("style"), { textContent: netCss }));

// [ключ, название, значение по умолчанию, пояснение, варианты]. Здесь только то, что уже работает.
const SETTINGS = {
  feed: { title: "Лента", about: "Две ленты, сети, скрытые слова", items: [
    ["startTab", "Открывать первой", "subs", "", { subs: "Подписки", me: "Для меня" }],
    ...NET_IDS.map((n) => [`show_${n}`, `Показывать посты из ${NETS[n].name}`, true]),
    ["ranker", "Порядок в «Для меня»", "local", "Приложение поднимает авторов, которых вы лайкаете и сохраняете. Подсчёт идёт на телефоне.", { local: "Приложение", net: "Соцсети" }],
    ["why", "Объяснять, почему пост в «Для меня»", true],
    ["reposts", "Показывать репосты", true],
    ["replies", "Показывать ответы в «Подписках»", true],
    ["keepPlace", "Открывать ленту там, где остановились", true],
    ["counts", "Показывать число лайков", true],
    ["muted", "Скрывать посты со словами", "", "Перечислите через запятую", "text"],
  ] },
  media: { title: "Фото и видео", about: "Автозапуск видео и гифок", items: [
    ["autoplay", "Запускать видео без звука, когда оно на экране", false],
    ["gifs", "Запускать гифки сразу", true],
  ] },
  privacy: { title: "Приватность", about: "Вход по отпечатку, скрытие экрана", items: [
    ["lock", "Открывать по отпечатку или PIN телефона", false, "При запуске и если вы вернулись больше чем через минуту."],
    ["hideApp", "Скрывать экран в списке приложений", false, "Заодно запрещает снимки экрана в приложении."],
  ] },
  browser: { title: "Браузер", about: "Реклама, трекеры, куки сайтов", items: [
    ["openIn", "Открывать ссылки", "app", "", { app: "В приложении", system: "В другом браузере" }],
    ["adblock", "Блокировать рекламу и трекеры", true, "По открытым спискам EasyList и EasyPrivacy. Часть рекламы может проходить."],
    ["https", "Только защищённые сайты", true],
    ["forget", "Забывать сайты после закрытия", true],
  ] },
  translate: { title: "Перевод", about: "На какой язык и что переводить", items: [
    ["lang", "На какой язык переводить", "", "", ["", "ru", "uk", "en", "de", "es", "fr", "it", "pl", "pt", "tr"]],
    ["translateAll", "Показывать всё сразу на моём языке", true, "Лента переводится сама, пока вы листаете."],
    ["langsAny", "Скачивать языки через мобильный интернет", false, "Один язык весит 25–50 МБ. Если выключено, скачиваем только по Wi-Fi."],
  ] },
  updates: { title: "Обновления", about: "Новые версии с GitHub", items: [
    ["updates", "Проверять обновления", true, "При запуске приложение спрашивает у GitHub номер последней версии. По Wi-Fi скачивает её само, ставите вы. О вас ничего не передаётся, но GitHub видит IP-адрес."],
  ] },
  look: { title: "Внешний вид", about: "Тема, размер текста, анимации", items: [
    ["theme", "Тема", "auto", "", { auto: "Как в телефоне", light: "Светлая", dark: "Тёмная" }],
    ["size", "Размер текста", "m", "", { s: "Мелкий", m: "Обычный", l: "Крупный" }],
    ["compact", "Плотная лента", false],
    ["motion", "Анимации", true, "Если в телефоне включено уменьшение движения, анимации отключатся сами."],
  ] },
};
const DEFAULTS = { welcomed: false, postTo: NET_IDS, mutedUsers: [], keepLangs: [], places: {}, ...Object.fromEntries(Object.values(SETTINGS).flatMap((s) => s.items.map((i) => [i[0], i[2]]))) };
let prefs = { ...DEFAULTS, ...window.BOOT.prefs };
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
