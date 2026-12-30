// Экраны говорят с двумя сторонами: api() — ядро на Python, Native — оболочка Android.
const state = { tab: "feed", feed: prefs.startTab, stack: [], on: JSON.parse(Native.logins()), scroll: {}, posts: new Map(),
  lists: { subs: [], me: [] }, saved: [], thread: null, person: null, notices: [], noticesAt: 0, fresh: { subs: new Set(), me: new Set() }, placed: {}, busy: {}, trouble: {}, until: {}, fetched: {}, cut: {}, whole: {}, update: { state: "", version: "", percent: 0 }, updateAsked: false };
const REPO = "https://github.com/DezFix/orbifeed";
const current = () => state.stack.at(-1);
const remember = (list) => { list.forEach((p) => p && state.posts.set(p.id, p)); return list; };

function toast(text) {
  $("#toast").textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("show"), 2800);
}

// ---------- Движение ----------
const TABS = [["feed", "home", "Лента"], ["notices", "bell", "Уведомления"], ["compose", "plus", "Новый пост"], ["saved", "save", "Сохранённое"], ["settings", "gear", "Настройки"]];
const motion = () => prefs.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const anim = (el, frames, duration) => (el && motion() ? el.animate(frames, { duration, easing: "cubic-bezier(.2, .8, .3, 1)" }) : null);
const slide = (dir) => dir && anim($("#screen"), [{ transform: `translateX(${dir * 36}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], 240);
const setInert = (on) => { for (const s of ["#bar", "#screen", "#nav"]) $(s).inert = on; };
const refocus = (sel) => $(sel)?.focus({ preventScroll: true });

$("#nav").innerHTML = `<span class="pill"></span>` + TABS.map(([k, ic, label]) =>
  `<button data-do="${k === "compose" ? k : "tab"}" data-to="${k}" aria-label="${label}">${icon(ic)}</button>`).join("");

// ---------- Экраны ----------
const emptyHtml = (t) => `<p class="empty">${t}</p>`;
const rowHtml = (attrs, title, about) => `<button class="row" ${attrs}><span><strong>${title}</strong><small>${about}</small></span>${icon("next")}</button>`;
const active = () => NET_IDS.filter((n) => state.on[n] && prefs[`show_${n}`]);

function visible(list) {
  const muted = prefs.muted.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean);
  return list.filter((p) => prefs[`show_${p.net}`] && (prefs.reposts || !p.by) && (prefs.replies || !p.is_reply || state.feed !== "subs") &&
    !prefs.mutedUsers.includes(personId(p).toLowerCase()) &&
    !muted.some((w) => `${p.text} ${p.quote?.text || ""}`.toLowerCase().includes(w)));
}

// Сеть отказала аккаунту: до этого времени приложение к ней не обращается
const stopped = (n) => Date.now() < (state.until[n] || 0);
function stopText(n) {
  const name = NETS[n].name, time = new Date(state.until[n]).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  return { locked: `${name} просит подтвердить, что это вы. Откройте ${name} и пройдите проверку`, suspended: `${name} заблокировал ваш аккаунт. Откройте ${name}, чтобы узнать причину` }[state.trouble[n]]
    || `${name} просит подождать. Новое загрузим после ${time}`;
}
function troubleHtml() {
  return NET_IDS.map((n) => {
    const name = esc(NETS[n].name);
    if (!state.on[n]) return `<button class="alert" data-do="login" data-net="${n}">Войти в ${name}, чтобы видеть посты</button>`;
    if (stopped(n)) return state.trouble[n] === "limited" ? `<p class="alert calm" role="status">${esc(stopText(n))}</p>` : `<button class="alert" data-do="page" data-net="${n}" data-page="home">${esc(stopText(n))}</button>`;
    const why = { failed: `Новые посты из ${name} пока не загрузились. Повторить`,
      old: `Для ${name} обновите Android System WebView в Google Play` }[state.trouble[n]];
    if (why) return `<button class="alert" data-do="refresh">${why}</button>`;
    return "";
  }).join("");
}

// Полоска над лентой: только когда от пользователя что-то нужно или он сам нажал «Обновить»
function updateHtml() {
  const { state: s, version, percent } = state.update, v = esc(version);
  if (s === "ready" || s === "found") return `<button class="alert" data-do="update">Вышла версия ${v}. ${s === "ready" ? "Установить" : "Скачать (около 40 МБ) и установить"}</button>`;
  if (!state.updateAsked) return "";
  if (s === "loading") return `<p class="alert calm">Скачиваем версию ${v}: ${percent}%</p>`;
  if (s === "installing") return `<p class="alert calm">Устанавливаем версию ${v}. Приложение закроется, откройте его снова.</p>`;
  if (s === "failed") return `<button class="alert" data-do="update">Версия ${v} не установилась. Повторить</button>`;
  return "";
}
function updateText() {
  const { state: s, version, percent } = state.update, v = esc(version);
  return { checking: "Проверяем", latest: "У вас последняя версия", offline: "GitHub не ответил. Проверьте интернет и повторите.", found: `Вышла версия ${v}`, ready: `Версия ${v} скачана`,
    loading: `Скачиваем версию ${v}: ${percent}%`, installing: `Устанавливаем версию ${v}`, failed: `Версия ${v} не установилась` }[s] || "Ещё не проверяли";
}
const updateRow = () => {
  const s = state.update.state, install = ["found", "ready", "failed"].includes(s), busy = ["checking", "loading", "installing"].includes(s);
  return `<div class="setting"><div><strong>Версия ${esc(Native.version())}</strong><small role="status">${updateText()}</small></div>
    <button class="${install ? "primary" : "secondary"}" data-do="${install ? "update" : "checkUpdate"}" ${busy ? "disabled" : ""}>${install ? "Обновить" : "Проверить"}</button></div>`;
};

// Серые заготовки, пока первых постов ещё нет
const SKELETON = `<p role="status">Загружаем посты</p><div class="ghosts" aria-hidden="true">${"<div><i></i><b></b><b></b><b></b></div>".repeat(4)}</div>`;

const screens = {
  feed: () => {
    const list = visible(state.lists[state.feed]);
    const busy = Object.values(state.busy).some(Boolean);
    return { list, html: `<div id="alerts">${updateHtml()}${troubleHtml()}<div id="langbar">${langHtml()}</div></div><div id="list"></div><div class="empty" id="foot">${busy ? (list.length ? "Загружаем посты" : SKELETON) : list.length ? "" :
      active().length ? "Постов пока нет. Нажмите «Обновить»." : "Войдите хотя бы в один аккаунт."}</div>` };
  },
  notices: noticesScreen,
  person: personScreen,
  search: searchScreen,
  saved: () => ({ title: "Сохранённое", html: state.saved.map((p) => postHtml(p)).join("") ||
    emptyHtml("Нажмите на закладку под постом, и он появится здесь. Список хранится только на телефоне.") }),
  settings: () => ({ title: "Настройки", html:
    `<div class="promise">${icon("shield")}<p>Приложение не собирает о вас данные: в нём нет телеметрии, рекламы и своего сервера.</p></div>` +
    rowHtml('data-do="go" data-to="accounts"', "Аккаунты", `Вход в ${NET_IDS.map((n) => esc(NETS[n].name)).join(" и ")}`) +
    Object.entries(SETTINGS).map(([k, s]) => rowHtml(`data-do="go" data-to="section" data-arg="${k}"`, s.title, s.about)).join("") +
    rowHtml('data-do="go" data-to="storage"', "Данные на телефоне", "Кэш и сброс настроек") +
    rowHtml('data-do="go" data-to="report"', "Диагностика", "Как загружалась лента") +
    `<button class="row" data-do="go" data-to="about"><span><strong>О приложении</strong><small>Свободная программа с открытым кодом</small></span>${GPL}</button>` +
    rowHtml('data-do="welcome"', "Приветствие", "Показать первые экраны ещё раз") }),
  about: () => ({ title: "О приложении", html: `<div class="about"><img src="/static/logo.webp" alt="" width="96" height="96"><div><h2>Orbifeed</h2><small>Версия ${esc(Native.version())}</small></div></div>
    <p class="note">Бесплатная программа с открытым исходным кодом. Её можно свободно использовать, изучать, менять и передавать другим на условиях лицензии GNU GPL 3.0. Гарантий нет.</p>
    <button class="row" data-do="link" data-url="${REPO}/blob/main/LICENSE"><span><strong>Лицензия</strong><small>GNU General Public License, версия 3</small></span>${GPL}</button>` +
    rowHtml(`data-do="link" data-url="${REPO}"`, "Исходный код", "github.com/DezFix/orbifeed") + rowHtml(`data-do="link" data-url="${REPO}/issues"`, "Сообщить об ошибке", "Нужен аккаунт GitHub, сообщения видны всем") +
    `<p class="note">Внутри: Python, Flask, Chaquopy, AndroidX, переводчик Bergamot (MPL 2.0) и списки EasyList и EasyPrivacy.</p>` }),
  accounts: () => ({ title: "Аккаунты", html: NET_IDS.map((n) => `<div class="setting"><div><strong>${esc(NETS[n].name)}</strong>
    <small>${state.on[n] ? "Вход выполнен" : "Вход не выполнен"}</small></div>
    <button class="${state.on[n] ? "secondary" : "primary"}" data-do="${state.on[n] ? "logout" : "login"}" data-net="${n}">${state.on[n] ? "Выйти" : "Войти"}</button></div>`).join("") +
    `<p class="note">Вы входите на настоящей странице сети. Куки хранятся только на телефоне, «Выйти» удаляет их и загруженные посты этой сети.</p>` }),
  report: () => ({ title: "Диагностика", html: `<div class="full"><p class="note">Журнал последних загрузок. В нём нет имён, постов и паролей. Он никуда не отправляется и стирается при закрытии приложения.</p>
    <pre class="report">${esc(Native.report())}</pre><div class="answer"><button class="primary wide" data-do="copy">Скопировать</button></div></div>` }),
  storage: () => ({ title: "Данные на телефоне", html: [["cache", "Загруженные посты", "Сохранённое останется", "Очистить"],
    ["dropLangs", "Скачанные языки", "Для перевода их придётся скачать снова", "Удалить"], ["reset", "Настройки", "Вернуть как было вначале", "Сбросить"]].map(([k, t, a, b]) =>
    `<div class="setting"><div><strong>${t}</strong><small>${a}</small></div><button class="secondary" data-do="${k}">${b}</button></div>`).join("") }),
  section: (key) => ({ title: SETTINGS[key].title, html: SETTINGS[key].items.map(([k, label, , hint, opts]) => {
    const small = hint ? `<small>${hint}</small>` : "";
    if (opts === "text") return `<label class="setting tall"><strong>${label}</strong>${small}<input data-pref="${k}" value="${esc(prefs[k])}"></label>`;
    if (Array.isArray(opts)) return `<label class="setting tall"><strong>${label}</strong>${small}<select data-pref="${k}">${opts.map((v) =>
      `<option value="${v}" ${prefs[k] === v ? "selected" : ""}>${esc(v ? langName(v) : `Как в телефоне: ${langName(PHONE_LANG)}`)}</option>`).join("")}</select></label>`;
    if (opts) return `<div class="setting tall"><strong id="l-${k}">${label}</strong>${small}<div class="choice" role="group" aria-labelledby="l-${k}">${Object.entries(opts).map(([v, t]) =>
      `<button data-do="choose" data-key="${k}" data-value="${v}" aria-pressed="${prefs[k] === v}">${t}</button>`).join("")}</div></div>`;
    return `<label class="setting"><span><strong>${label}</strong>${small}</span><input type="checkbox" role="switch" data-pref="${k}" ${prefs[k] ? "checked" : ""}></label>`;
  }).join("") + (key === "updates" ? updateRow() + rowHtml(`data-do="link" data-url="${REPO}/releases"`, "Все версии", "Что менялось, на GitHub") : "") +
    (key === "translate" ? `<p class="note">Каждый новый язык скачивается один раз с сервера Mozilla, тексты никуда не отправляются.</p>${keepHtml()}` : "") + (key === "browser" ? rowHtml('data-do="link" data-url="https://easylist.to/"', "Списки блокировки", "EasyList и EasyPrivacy, easylist.to") : "") }),
  post: (id) => {
    const t = state.thread?.id === id ? state.thread : { post: state.posts.get(id), comments: [] };
    const net = id.split(":")[0], name = esc(NETS[net].name), busy = visiting.has(id);
    if (!t.post) return { title: "Пост", html: emptyHtml(busy || !state.thread ? "Загружаем пост" : `${name} не показал этот пост. Возможно, он удалён или закрыт. <button class="inline" data-do="again">Повторить</button>`) };
    const before = t.comments.filter((p) => p.ts < t.post.ts), after = t.comments.filter((p) => p.ts >= t.post.ts);
    return { title: "Пост", html: `<div class="full">` + before.map((p) => postHtml(p)).join("") + postHtml(t.post) + `<h2 class="sub">Комментарии</h2>` + after.map((p) => `<div class="comment ${p.net}" data-post="${esc(p.id)}">
      <div class="by">${nameHtml(p)}<span class="time">${ago(p.ts)}</span></div>${textBlock(p.id, p.net, p.text, p.lang)}${mediaHtml(p)}${extrasHtml(p)}${actsHtml(p)}</div>`).join("") +
      (busy ? emptyHtml("Загружаем комментарии") : after.length ? "" : emptyHtml(t.failed ? `Комментарии не загрузились. <button class="inline" data-do="again">Повторить</button>` : "Пока никто не ответил.")) +
      `<div class="answer"><button class="primary wide" data-do="answer" data-id="${esc(id)}">Ответить</button></div></div>` };
  },
};

// Оставляем на месте уже показанные посты, чтобы видео не прерывалось, а лента не прыгала.
// Рисуем не всю ленту, а начало до места чтения и немного дальше. Остальное добавляется при листании.
const STEP = 40;
function patchList(full) {
  const box = $("#list"), screen = $("#screen"), feed = state.feed;
  const barTop = screen.getBoundingClientRect().top;
  const anchor = screen.scrollTop > 60 ? [...box.children].find((el) => el.getBoundingClientRect().bottom > barTop) : null;
  const before = anchor?.getBoundingClientRect().top;
  if (!anchor && box.children.length) state.cut[feed] = 0; // вернулись наверх
  const place0 = !state.placed[feed] && prefs.keepPlace && prefs.places[feed]?.id, need = anchor?.dataset.post || place0;
  state.cut[feed] = Math.max(state.cut[feed] || STEP, need ? full.findIndex((p) => p.id === need) + 1 + STEP : 0);
  const list = full.slice(0, state.cut[feed]);
  const old = new Map([...box.children].map((el) => [el.dataset.post, el]));
  let place = box.firstElementChild, passed = false;
  for (const p of list) {
    const why = state.feed === "me" && prefs.why ? p.why || `Из рекомендаций ${NETS[p.net].name}` : "";
    const { now, ...rest } = p;
    const sig = JSON.stringify([rest, why, prefs.counts]);
    let el = old.get(p.id);
    if (!el || el.sig !== sig) {
      const fresh = document.createRange().createContextualFragment(postHtml(p, why)).firstElementChild;
      fresh.sig = sig;
      if (el) { if (place === el) place = fresh; el.replaceWith(fresh); }
      el = fresh;
    }
    if (anchor && !passed && !old.has(p.id) && box.children.length) state.fresh[state.feed].add(p.id);
    if (p.id === anchor?.dataset.post) passed = true;
    old.delete(p.id);
    if (el === place) place = place.nextElementSibling; else box.insertBefore(el, place);
  }
  old.forEach((el) => { if (el === place) place = place.nextElementSibling; el.remove(); });
  if (anchor) {
    const now = box.querySelector(`[data-post="${CSS.escape(anchor.dataset.post)}"]`);
    if (now) screen.scrollTop += now.getBoundingClientRect().top - before;
  }
  watchVideos();
  drawFresh();
}

// Дочитали почти до конца нарисованного: рисуем дальше. true — было что рисовать
function growList() {
  const s = $("#screen"), full = visible(state.lists[state.feed]), cut = state.cut[state.feed] || STEP;
  if (cut >= full.length) return false;
  if (s.scrollTop + s.clientHeight > s.scrollHeight - 2400) { state.cut[state.feed] = cut + STEP; patchList(full); }
  return true;
}

// ---------- Место в ленте ----------
// Новые посты встают сверху, а вы остаётесь там, где читали. Кнопка показывает, сколько выше непрочитанного.
function drawFresh() {
  const n = onFeed() ? state.fresh[state.feed].size : 0;
  $("#fresh").hidden = !n;
  if (n) $("#fresh").innerHTML = `${icon("up")}<span>Новых: ${n}</span>`;
}
function firstVisible() {
  const top = $("#screen").getBoundingClientRect().top;
  return [...($("#list")?.children || [])].find((el) => el.getBoundingClientRect().bottom > top + 1);
}
function readPlace() {
  const el = firstVisible(), fresh = state.fresh[state.feed];
  if (!el) return;
  if (fresh.size) { for (let x = el; x; x = x.nextElementSibling) fresh.delete(x.dataset.post); drawFresh(); }
  const place = $("#screen").scrollTop < 60 ? null : { id: el.dataset.post, dy: Math.round(el.getBoundingClientRect().top - $("#screen").getBoundingClientRect().top) };
  if (JSON.stringify(place) !== JSON.stringify(prefs.places[state.feed] ?? null)) savePlaces({ ...prefs.places, [state.feed]: place });
}
// Один раз после запуска возвращаемся туда, где остановились в прошлый раз
function restorePlace(feed) {
  if (state.placed[feed]) return;
  state.placed[feed] = true;
  const place = prefs.keepPlace && prefs.places[feed];
  const el = place && $(`#list [data-post="${CSS.escape(place.id)}"]`);
  if (el) $("#screen").scrollTop += el.getBoundingClientRect().top - $("#screen").getBoundingClientRect().top - place.dy;
}

const videoWatcher = new IntersectionObserver((entries) => entries.forEach(({ target: v, intersectionRatio: r }) => {
  const auto = v.dataset.kind === "gif" ? prefs.gifs : prefs.autoplay;
  if (r < 0.2) v.pause();
  else if (r >= 0.6 && auto && v.paused && !view.open) {
    // Одновременно играет только одно видео, гифкам это не мешает
    if (v.dataset.kind !== "gif") document.querySelectorAll("#screen video[data-kind=video]").forEach((x) => { if (x !== v) x.pause(); });
    v.muted = true;
    v.play().catch(() => {});
  }
}), { threshold: [0, 0.2, 0.6] });
const watchVideos = () => {
  document.querySelectorAll("#screen video").forEach((v) => {
    if (v.dataset.seen) return;
    v.dataset.seen = "1";
    v.addEventListener("play", () => v.parentElement.classList.add("playing"));
    v.addEventListener("pause", () => v.parentElement.classList.remove("playing"));
    videoWatcher.observe(v);
  });
  watchTexts();
};

function applyLook() {
  Object.assign($("#phone").dataset, { theme: themeNow(), size: prefs.size });
  $("#phone").classList.toggle("compact", prefs.compact);
  $("#phone").classList.toggle("still", !motion());
}

function render(keepScroll = true) {
  const route = current(), screen = $("#screen");
  const key = route ? `${route.name}:${route.arg}` : state.tab === "feed" ? `feed:${state.feed}` : state.tab;
  const same = screen.dataset.key === key;
  if (screen.dataset.key) state.scroll[screen.dataset.key] = screen.scrollTop;
  const s = screens[route ? route.name : state.tab](route?.arg);
  applyLook();
  const back = route ? `<button class="iconbtn" data-do="back" aria-label="Назад">${icon("back")}</button>` : "";
  $("#bar").innerHTML = s.title ? `${back}<h1>${s.title}</h1>`
    : `<button class="iconbtn" data-do="search" aria-label="Поиск">${icon("search")}</button><div class="tabs" role="group" aria-label="Лента" data-on="${state.feed}"><span class="thumb"></span>${[["subs", "Подписки"], ["me", "Для меня"]].map(([k, t]) =>
      `<button data-do="feed" data-to="${k}" aria-pressed="${state.feed === k}">${t}</button>`).join("")}</div>
      <button class="iconbtn refresh ${Object.values(state.busy).some(Boolean) ? "busy" : ""}" data-do="refresh" aria-label="Обновить">${icon("refresh")}</button>`;
  if (s.list && same) {
    const fresh = document.createRange().createContextualFragment(s.html);
    $("#alerts").replaceWith(fresh.querySelector("#alerts"));
    $("#foot").replaceWith(fresh.querySelector("#foot"));
    patchList(s.list);
  } else {
    screen.innerHTML = s.html;
    screen.dataset.key = key;
    if (s.list && !(keepScroll && state.scroll[key])) state.cut[state.feed] = 0;
    if (s.list) patchList(s.list); else watchVideos();
    screen.scrollTop = keepScroll ? state.scroll[key] || 0 : 0;
  }
  drawFresh();
  $("#nav").hidden = !!route;
  $("#nav").style.setProperty("--i", TABS.findIndex((t) => t[0] === state.tab));
  document.querySelectorAll("#nav button").forEach((b) =>
    b.dataset.to === state.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
}
const onFeed = () => state.tab === "feed" && !current();

// ---------- Загрузка ----------
async function loadFeed(feed) {
  // Каждый раз просим с запасом, иначе догруженные посты не попадут в список. Чтобы найти место чтения, сразу берём больше
  const n = Math.max(!state.placed[feed] && prefs.keepPlace && prefs.places[feed] ? 300 : 100, state.lists[feed].length + 60);
  const list = remember(await api(`feed/${feed}?n=${n}`));
  state.lists[feed] = list;
  state.whole[feed] = list.length < n; // в хранилище больше ничего нет
  if (onFeed() && state.feed === feed) { render(); if (state.lists[feed].length) restorePlace(feed); }
}
function refresh(force = false) {
  const nets = active();
  if (!nets.length || (!force && Date.now() - (state.fetched[state.feed] || 0) < 10 * 60e3)) return;
  state.fetched[state.feed] = Date.now();
  paging.delete(state.feed);
  nets.forEach((n) => { state.busy[n] = true; if (!stopped(n)) state.trouble[n] = ""; });
  Native.refresh(state.feed, nets.join(","));
  if (onFeed()) { if (force) $("#screen").scrollTo({ top: 0 }); render(); }
}
async function loadThread(id, failed = false) {
  const t = await api(`post/${encodeURIComponent(id)}`);
  remember([t.post, ...t.comments]);
  if (current()?.name !== "post" || current().arg !== id) return;
  state.thread = { ...t, id, failed };
  render();
}
// Ответы сети приходят пачкой, а экран обновляем один раз
const loading = new Map(); // что -> обещание, что экран это уже получит
function soon(what, load) {
  if (!loading.has(what)) loading.set(what, new Promise((r) => setTimeout(r, 250)).then(() => { loading.delete(what); return load(); }).catch(() => {}));
  return loading.get(what);
}
// Что бы ни прочитала оболочка в скрытом окне, обновляем нужный экран
function loadAny(what, failed) {
  const kind = what.split(":")[1][0];
  return kind === "@" ? loadPerson(what, failed) : kind === "!" ? loadNotices() : kind === "?" ? loadFound() : loadThread(what, failed);
}

// Сообщения от оболочки
const pauseTimers = {};
const events = {
  feed: ({ net, feed }) => { if (feed === state.feed && !stopped(net)) state.trouble[net] = ""; return soon(feed, () => loadFeed(feed)); },
  status: async ({ net, feed, state: s }) => {
    await loading.get(feed);
    state.busy[net] = false;
    state.trouble[net] = s === "done" || s === "login" ? "" : s;
    if (s !== "done") state.fetched[feed] = 0; // при следующем открытии ленты попробуем снова
    if (onFeed()) { render(); maybeMore(); }
  },
  paused: ({ net, state: s, until }) => {
    Object.assign(state, { trouble: { ...state.trouble, [net]: s }, until: { ...state.until, [net]: until } });
    if (onFeed()) render(); else if (s) toast(stopText(net));
    clearTimeout(pauseTimers[net]);
    const again = () => { state.fetched = {}; if (onFeed() && !document.hidden) refresh(); };
    if (!s) again(); // проверка пройдена
    else if (s === "limited") pauseTimers[net] = setTimeout(again, until - Date.now() + 1000);
  },
  look: ({ dark }) => { systemDark = dark; applyLook(); },
  update: (u) => {
    state.update = u;
    if (onFeed() || current()?.arg === "updates") render();
    if ($("#updatebox")) $("#updatebox").innerHTML = updateBox(); else offerUpdate();
  },
  moreDone: async ({ what }) => {
    await loading.get(what);
    const p = paging.get(what);
    if (!p?.busy || --p.wait > 0) return;
    clearTimeout(p.timer);
    p.busy = false;
    p.empty = countOf(what) > p.len ? 0 : p.empty + 1;
    if (p.empty >= 2) { p.end = true; if (what === "me" && !countOf(what)) toast("Соцсети пока не прислали ничего нового"); if (!what.includes(":")) setTimeout(() => paging.delete(what), 60e3); }
    if (current()?.arg === what) render();
    maybeMore();
  },
  thread: ({ post }) => soon(post, () => loadAny(post, false)),
  threadDone: ({ post, ok }) => { visiting.delete(post); if (ok) visited.set(post, Date.now()); return loadAny(post, !ok).then(() => maybeMore()); },
  logins: (on) => {
    const added = NET_IDS.some((n) => on[n] && !state.on[n]);
    state.on = on;
    if (!$("#welcome").hidden) showWelcome(welcomeStep, false); else render();
    if (added) refresh(true);
  },
  acted: (r) => {
    if (r.kind === "send") return sent(r);
    if (r.ok) return;
    const net = r.id.split(":")[0];
    ({ like: mark, repost: markRepost, follow: setFollow })[r.kind](r.id, !r.on);
    const name = NETS[r.id.split(":")[0]].name, what = { like: "Лайк", repost: "Репост", follow: "Подписка" }[r.kind];
    toast(r.paused && stopped(net) ? stopText(net) : r.clicked ? `${name} не подтвердил действие «${what}». Проверьте позже.` : `${name}: действие «${what}» не прошло, попробуйте ещё раз`);
  },
  savedFile: ({ ok }) => toast(ok ? "Сохраняем в «Загрузки»" : "Не получилось сохранить файл"),
};
window.onNative = (name, data) => events[name]?.(data);
// Кнопка «Назад» на телефоне. false — приложение можно свернуть.
window.onBack = () => {
  if (view.open) { closeViewer(); return true; }
  if (!$("#welcome").hidden) { if (!welcomeStep) return false; showWelcome(welcomeStep - 1); return true; }
  if (!$("#sheet").hidden) { closeSheet(); return true; }
  if (current()) { actions.back(); return true; }
  if (state.tab !== "feed") { actions.tab({ to: "feed" }); return true; }
  return false;
};

// ---------- Новая версия ----------
function updateBox() {
  const { state: s, version, percent, notes } = state.update, busy = s === "installing" || (state.updateAsked && s === "loading");
  const line = s === "installing" ? "Устанавливаем. Приложение закроется, откройте его снова." : s === "loading" ? `Скачиваем: ${percent}%` : s === "failed" ? "Не установилось. Попробуйте ещё раз." : s === "found" ? "Нужно скачать около 40 МБ." : "Уже скачано.";
  return `<h2>Orbifeed ${esc(version)}</h2>${notes?.length ? `<p class="meta">Что нового</p><ul class="news">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <p class="note" role="status">${line}</p><button class="primary wide" data-do="update" ${busy ? "disabled" : ""}>Обновить</button><button class="secondary wide" data-do="updateLater">${busy ? "Скрыть" : "Позже"}</button>`;
}
// Окно появляется само, но не поверх другого окна и не чаще раза в сутки для одной версии
function offerUpdate() {
  const { state: s, version } = state.update, later = prefs.updateLater;
  if (!["found", "ready", "loading"].includes(s) || !version || state.offered === version) return;
  if (later?.version === version && Date.now() - later.at < 864e5) return;
  clearTimeout(offerUpdate.timer);
  if (!$("#sheet").hidden || !$("#welcome").hidden || view.open || document.activeElement?.matches("input, textarea")) { offerUpdate.timer = setTimeout(offerUpdate, 3000); return; }
  state.offered = version;
  openSheet(`<div id="updatebox">${updateBox()}</div>`);
}

// ---------- Выезжающее окно ----------
let lastFocus = null;
function openSheet(html) {
  if ($("#sheet").hidden) lastFocus = document.activeElement;
  for (const s of ["#sheet", "#shade"]) $(s).getAnimations().forEach((a) => a.cancel());
  $("#sheet").innerHTML = html;
  $("#sheet").hidden = $("#shade").hidden = false;
  setInert(true);
  anim($("#sheet"), [{ transform: "translateY(100%)" }, { transform: "none" }], 280);
  anim($("#shade"), [{ opacity: 0 }, { opacity: 1 }], 200);
  ($("#sheet textarea") || $("#sheet button"))?.focus();
}
function closeSheet() {
  setInert(false);
  const hide = () => { $("#sheet").hidden = $("#shade").hidden = true; $("#sheet").innerHTML = ""; };
  const out = anim($("#sheet"), [{ transform: "none" }, { transform: "translateY(100%)" }], 200);
  if (out) { anim($("#shade"), [{ opacity: 1 }, { opacity: 0 }], 200); out.onfinish = hide; } else hide();
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
}
const sheetHead = (t) => `<div class="sheethead"><h2>${t}</h2><button class="iconbtn" data-do="close" aria-label="Закрыть">${icon("close")}</button></div>`;

// ---------- Действия ----------
const go = (name, arg) => { state.stack.push({ name, arg }); render(false); slide(1); $("#screen").focus(); };
const copies = (id) => new Set([state.posts.get(id), ...state.lists.subs, ...state.lists.me, ...state.saved, state.thread?.post, ...(state.thread?.comments || []),
  ...(state.person?.posts || []), ...search.posts].filter((p) => p?.id === id));
function mark(id, on) {
  for (const p of copies(id)) if (p.liked !== on) { p.liked = on; p.likes = Math.max(0, p.likes + (on ? 1 : -1)); }
  api("liked", { id, on });
  redrawActs(id);
}
function markRepost(id, on) {
  for (const p of copies(id)) if (p.reposted !== on) { p.reposted = on; p.reposts = Math.max(0, p.reposts + (on ? 1 : -1)); }
  api("reposted", { id, on });
  redrawActs(id);
}
function redrawActs(id) {
  document.querySelectorAll(`[data-acts="${CSS.escape(id)}"]`).forEach((el) => { el.outerHTML = actsHtml(state.posts.get(id)); });
}
const actions = {
  ...viewerActions,
  ...peopleActions,
  translate: (d) => translateId(d.id),
  getLang: (d) => downloadLang(d.id, d.pairs.split(",")),
  getLangs: () => { const ask = [...tr.ask]; tr.ask.clear(); ask.forEach((l) => fetchLang(l, true)); },
  keepLang: (d) => { tr.shown.clear(); setPref("keepLangs", prefs.keepLangs.includes(d.lang) ? prefs.keepLangs.filter((l) => l !== d.lang) : [...prefs.keepLangs, d.lang]); render(); },
  dropLangs: async () => { await fetch("/api/langs", { method: "DELETE" }); resetEngine(); changeLang(); toast("Скачанные языки удалены"); },
  fresh: () => { state.fresh[state.feed].clear(); drawFresh(); $("#screen").scrollTo({ top: 0, behavior: motion() ? "smooth" : "auto" }); },
  tab: async (d) => {
    const dir = Math.sign(TABS.findIndex((t) => t[0] === d.to) - TABS.findIndex((t) => t[0] === state.tab));
    if (!dir && d.to === "feed") { $("#screen").scrollTo({ top: 0, behavior: motion() ? "smooth" : "auto" }); return; }
    if (d.to === "saved") state.saved = remember(await api("saved"));
    state.tab = d.to; render(); slide(dir);
    if (d.to === "notices") {
      if (Date.now() - state.noticesAt > 60e3) { state.noticesAt = Date.now(); NET_IDS.filter((n) => state.on[n] && NETS[n].own_notices).forEach((n) => visit(`${n}:!`)); }
      loadNotices();
    }
    anim($(`#nav [data-to="${d.to}"] .icon`), [{ transform: "scale(.7)" }, { transform: "scale(1.18)" }, { transform: "none" }], 320);
  },
  feed: (d) => {
    if (state.feed === d.to) return;
    state.feed = d.to; render();
    const dir = d.to === "me" ? 1 : -1;
    slide(dir);
    anim($(".thumb"), [{ transform: `translateX(${dir > 0 ? 0 : 100}%)` }, { transform: `translateX(${dir > 0 ? 100 : 0}%)` }], 260);
    refocus(`#bar [data-to="${d.to}"]`);
    loadFeed(d.to).then(() => refresh());
  },
  refresh: () => refresh(true),
  go: (d) => go(d.to, d.arg),
  back: () => {
    state.stack.pop(); render(); slide(-1);
    const route = current();
    if (route?.name === "post") loadThread(route.arg);
    if (route?.name === "person") loadPerson(route.arg);
  },
  again: () => { paging.delete(current().arg); visit(current().arg, state.posts.get(current().arg)?.url); render(); },
  open: (d) => {
    if (current()?.name === "post" && current().arg === d.id) return;
    if (!$("#sheet").hidden) closeSheet();
    state.thread = null;
    paging.delete(d.id);
    visitOnce(d.id, d.url || state.posts.get(d.id)?.url || "");
    go("post", d.id);
    loadThread(d.id);
  },
  like: (d) => {
    const p = state.posts.get(d.id), on = !p.liked;
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    mark(d.id, on);
    refocus(`[data-acts="${CSS.escape(d.id)}"] .like`);
    if (on) anim($(`[data-acts="${CSS.escape(d.id)}"] .like .icon`), [{ transform: "scale(.6)" }, { transform: "scale(1.35)" }, { transform: "none" }], 340);
    Native.act("like", d.id, on);
  },
  repost: (d) => {
    const p = state.posts.get(d.id);
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    openSheet(sheetHead(p.reposted ? "Убрать репост?" : "Сделать репост?") + `<p class="meta">${esc(p.name)}: ${esc(p.text.slice(0, 140))}</p>
      <button class="primary wide" data-do="repostNow" data-id="${esc(d.id)}">${p.reposted ? "Убрать репост" : `Репост в ${esc(NETS[p.net].name)}`}</button>`);
  },
  repostNow: (d) => { const on = !state.posts.get(d.id).reposted; closeSheet(); markRepost(d.id, on); Native.act("repost", d.id, on); },
  more: (d) => {
    const p = state.posts.get(d.id), id = esc(d.id), who = personId(p), t = TEXTS.get(d.id);
    const line = (attrs, ic, text) => `<button class="line" ${attrs}>${icon(ic)}<span>${text}</span></button>`;
    openSheet(sheetHead("Пост") + line(`data-do="share" data-url="${esc(p.url)}"`, "out", "Поделиться ссылкой") + line(`data-do="copyLink" data-url="${esc(p.url)}"`, "copy", "Скопировать ссылку") +
      (t && isForeign(t) ? line(`data-do="menuTranslate" data-id="${id}"`, "translate", isTranslated(d.id, t) ? "Показать оригинал" : "Перевести") : "") +
      line(`data-do="person" data-id="${esc(who)}"`, "person", `Страница: ${esc(p.name)}`) +
      line(`data-do="mute" data-id="${esc(who)}"`, "close", prefs.mutedUsers.includes(who.toLowerCase()) ? "Вернуть автора в ленту" : "Скрыть автора из ленты") +
      line(`data-do="original" data-id="${id}"`, "next", `Открыть на сайте ${esc(NETS[p.net].name)}`));
  },
  share: (d) => { closeSheet(); Native.share(d.url); },
  copyLink: (d) => { closeSheet(); Native.copy(d.url); toast("Ссылка скопирована"); },
  menuTranslate: (d) => { closeSheet(); translateId(d.id); },
  save: async (d) => {
    const p = state.posts.get(d.id), on = !p.saved;
    await api("save", { id: d.id, on });
    for (const q of copies(d.id)) q.saved = on;
    redrawActs(d.id);
    refocus(`[data-acts="${CSS.escape(d.id)}"] .save`);
    toast(on ? "Сохранено на телефоне" : "Убрано из сохранённого");
  },
  original: (d) => closeSheet() || Native.page(state.posts.get(d.id).net, state.posts.get(d.id).url),
  link: (d) => {
    const own = inApp(d.url);
    if (own?.post) return actions.open({ id: own.post, url: d.url });
    if (own?.person) return actions.person({ id: own.person });
    Native.open(d.url);
  },
  update: () => {
    state.updateAsked = true;
    if (!$("#updatebox")) openSheet(`<div id="updatebox">${updateBox()}</div>`);
    Native.installUpdate();
  },
  updateLater: () => { setPref("updateLater", { version: state.update.version, at: Date.now() }); closeSheet(); },
  checkUpdate: () => Native.checkUpdate(),
  copy: () => { Native.copy(Native.report()); toast("Скопировано"); },
  page: (d) => Native.page(d.net, d.page),
  close: closeSheet,
  choose: (d) => {
    setPref(d.key, d.value); render();
    if (d.key === "ranker") loadAfterPrefs();
    refocus(`[data-key="${d.key}"][data-value="${d.value}"]`);
  },
  login: (d) => Native.login(d.net),
  logout: async (d) => { Native.logout(d.net); state.busy[d.net] = false; visited.clear(); Native.clearPictures(); await api("clear", { net: d.net }); await Promise.all([loadFeed("subs"), loadFeed("me")]); toast(`Вы вышли из ${NETS[d.net].name}`); },
  cache: async () => { visited.clear(); Native.clearPictures(); await api("clear", {}); state.lists = { subs: [], me: [] }; state.fetched = {}; toast("Загруженные посты удалены"); },
  reset: () => { for (const k in DEFAULTS) if (!["welcomed", "places", "mutedUsers"].includes(k)) setPref(k, DEFAULTS[k]); changeLang(); render(); toast("Настройки сброшены"); },
  welcome: () => showWelcome(0),
  wstep: (d) => showWelcome(Number(d.n)),
  wchoose: (d) => { setPref(d.key, d.value); if (d.key === "startTab") state.feed = d.value; applyLook(); showWelcome(2, false); refocus(`#welcome [data-key="${d.key}"][data-value="${d.value}"]`); },
  wdone: () => { setPref("welcomed", true); Object.assign(state, { tab: "feed", stack: [] }); render(false); hideWelcome(); loadFeed(state.feed).then(() => refresh()); },
};
const loadAfterPrefs = () => setTimeout(() => loadFeed("me"), 400);

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-do]");
  if (b) return actions[b.dataset.do](b.dataset);
  if (e.target.id === "shade") return closeSheet();
  const post = e.target.closest("[data-post]");
  if (post && !e.target.closest("button, .poll") && !String(getSelection())) actions.open({ id: post.dataset.post });
});
document.addEventListener("input", (e) => {
  if (e.target.id === "draft") return checkDraft();
  if (e.target.dataset.target) return pickTarget(e.target.dataset.target, e.target.checked);
  const k = e.target.dataset.pref;
  if (!k) return;
  if (k === "lock" && e.target.checked && !Native.canLock()) { e.target.checked = false; return toast("Сначала включите блокировку экрана в настройках телефона"); }
  setPref(k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  applyLook();
  if (k === "lang") { changeLang(); render(); }
  if (k === "translateAll") { tr.shown.clear(); render(); }
});
// Если картинка не загрузилась, убираем её, под аватаром останется буква.
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.remove(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") window.onBack();
  if (e.key === "Enter" && e.target.getAttribute("role") === "link") e.target.click();
});
// Что догружать, когда дочитали до конца: ленту, посты человека или найденное
function morePlace() {
  if (onFeed()) return active().length && state.lists[state.feed].length ? [[state.feed, active().join(",")]] : null;
  const r = current();
  if (r?.name === "person" && state.person?.posts.length) return [[r.arg, r.arg.split(":")[0]]];
  if (r?.name === "post" && state.thread?.id === r.arg && state.thread.comments.length) return [[r.arg, r.arg.split(":")[0]]];
  if (r?.name === "search" && search.text) return searchKeys().map((k) => [k, k.split(":")[0]]);
  return null;
}
// Догрузка повторяется, пока до конца списка близко и сеть присылает новое. Два пустых ответа подряд — посты кончились.
const paging = new Map(); // что листаем -> { busy, wait, len, empty, end }
const countOf = (what) => (what === "me" ? state.lists.me.filter((p) => p.now) : !what.includes(":") ? state.lists[what] : what.includes(":?") ? [...search.people, ...search.posts] : state.thread?.id === what ? state.thread.comments : state.person?.id === what ? state.person.posts : []).length;
// В «Для меня» новое просим, когда заканчиваются посты последнего обновления: ниже уже виденные
function farFromEnd(s) {
  if (!onFeed() || state.feed !== "me") return s.scrollTop + s.clientHeight < s.scrollHeight - 1600;
  const last = visible(state.lists.me).filter((p) => p.now).at(-1), el = last && $(`#list [data-post="${CSS.escape(last.id)}"]`);
  if (last && !el) return true; // ещё не нарисован
  return !!el && el.getBoundingClientRect().bottom > s.getBoundingClientRect().bottom + 1600;
}
let reading = false;
function maybeMore(force = false) {
  const s = $("#screen");
  if (onFeed() && growList()) return;
  if (onFeed() && Object.values(state.busy).some(Boolean)) return; // сначала закончится обновление
  if (onFeed()) {
    const feed = state.feed;
    if (!force && farFromEnd(s)) return;
    if (!state.whole[feed] && state.lists[feed].length && state.lists[feed].length < 1500) { // сначала то, что уже есть на телефоне
      if (!reading) { reading = true; loadFeed(feed).catch(() => {}).then(() => { reading = false; maybeMore(); }); }
      return;
    }
  } else if (!force && farFromEnd(s)) return;
  for (const [what, all] of morePlace() || []) {
    const nets = all.split(",").filter((n) => !stopped(n)).join(",");
    if (!nets) continue;
    const p = paging.get(what) || { empty: 0 };
    if (p.busy || p.end || visiting.has(what)) continue;
    Object.assign(p, { busy: true, wait: nets.split(",").length, len: countOf(what) });
    p.timer = setTimeout(() => { p.busy = false; }, 40e3);
    paging.set(what, p);
    Native.more(what, nets);
  }
}
let placeTimer, moreTimer, scrolledAt = 0;
$("#screen").addEventListener("scroll", () => {
  if (onFeed()) { clearTimeout(placeTimer); placeTimer = setTimeout(() => { if (onFeed()) readPlace(); }, 300); }
  scrolledAt = Date.now();
  moreTimer ||= setTimeout(() => { moreTimer = 0; maybeMore(); }, 120);
}, { passive: true });

// Вернулись в приложение: если прошло больше десяти минут, лента обновится сама
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { if (onFeed()) refresh(); return; }
  clearTimeout(placeTimer); // свернули сразу после листания: место ещё не прочитано
  if (onFeed() && state.placed[state.feed]) readPlace();
  flushPlaces();
});

Native.setPrefs(JSON.stringify(prefs));
render();
if (prefs.welcomed) loadFeed(state.feed).then(() => refresh()); else showWelcome(0);
Native.ready();
