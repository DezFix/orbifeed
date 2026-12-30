// Экраны говорят с двумя сторонами: api() — ядро на Python, Native — оболочка Android.
const state = { tab: "feed", feed: prefs.startTab, stack: [], on: JSON.parse(Native.logins()), scroll: {}, posts: new Map(),
  lists: { subs: [], me: [] }, saved: [], thread: null, busy: {}, trouble: {}, fetched: {}, moreAt: 0, update: { state: "", version: "", percent: 0 }, updateAsked: false };
const current = () => state.stack.at(-1);
const remember = (list) => { list.forEach((p) => state.posts.set(p.id, p)); return list; };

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
  return list.filter((p) => prefs[`show_${p.net}`] && (prefs.reposts || !p.by) &&
    !muted.some((w) => `${p.text} ${p.quote?.text || ""}`.toLowerCase().includes(w)));
}

function troubleHtml() {
  return NET_IDS.map((n) => {
    const name = esc(NETS[n].name);
    if (!state.on[n]) return `<button class="alert" data-do="login" data-net="${n}">Войти в ${name}, чтобы видеть посты</button>`;
    const why = { failed: `Новые посты из ${name} пока не загрузились. Повторить`, limited: `${name} просит подождать. Повторить`,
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

const screens = {
  feed: () => {
    const list = visible(state.lists[state.feed]);
    const busy = Object.values(state.busy).some(Boolean);
    return { list, html: `<div id="alerts">${updateHtml()}${troubleHtml()}</div><div id="list"></div><p class="empty" id="foot">${busy ? "Загружаем посты" : list.length ? "" :
      active().length ? "Постов пока нет. Нажмите «Обновить»." : "Войдите хотя бы в один аккаунт."}</p>` };
  },
  notices: () => ({ title: "Уведомления", html: `<p class="note">Пока уведомления открываются на странице самой сети.</p>` + NET_IDS.map((n) => state.on[n]
    ? rowHtml(`data-do="page" data-net="${n}" data-page="notices"`, `Уведомления ${esc(NETS[n].name)}`, "Откроются внутри приложения")
    : rowHtml(`data-do="login" data-net="${n}"`, `Войти в ${esc(NETS[n].name)}`, "Нужен вход в аккаунт")).join("") }),
  saved: () => ({ title: "Сохранённое", html: state.saved.map((p) => postHtml(p)).join("") ||
    emptyHtml("Нажмите на закладку под постом, и он появится здесь. Список хранится только на телефоне.") }),
  settings: () => ({ title: "Настройки", html:
    `<div class="promise">${icon("shield")}<p>Приложение не собирает о вас данные: в нём нет телеметрии, рекламы и своего сервера.</p></div>` +
    rowHtml('data-do="go" data-to="accounts"', "Аккаунты", `Вход в ${NET_IDS.map((n) => esc(NETS[n].name)).join(" и ")}`) +
    Object.entries(SETTINGS).map(([k, s]) => rowHtml(`data-do="go" data-to="section" data-arg="${k}"`, s.title, s.about)).join("") +
    rowHtml('data-do="go" data-to="storage"', "Данные на телефоне", "Кэш и сброс настроек") +
    rowHtml('data-do="go" data-to="report"', "Диагностика", "Как загружалась лента") +
    rowHtml('data-do="welcome"', "Приветствие", "Показать первые экраны ещё раз") }),
  accounts: () => ({ title: "Аккаунты", html: NET_IDS.map((n) => `<div class="setting"><div><strong>${esc(NETS[n].name)}</strong>
    <small>${state.on[n] ? "Вход выполнен" : "Вход не выполнен"}</small></div>
    <button class="${state.on[n] ? "secondary" : "primary"}" data-do="${state.on[n] ? "logout" : "login"}" data-net="${n}">${state.on[n] ? "Выйти" : "Войти"}</button></div>`).join("") +
    `<p class="note">Вы входите на настоящей странице сети. Куки хранятся только на телефоне, «Выйти» удаляет их и загруженные посты этой сети.</p>` }),
  report: () => ({ title: "Диагностика", html: `<p class="note">Журнал последних загрузок. В нём нет имён, постов и паролей. Он никуда не отправляется и стирается при закрытии приложения.</p>
    <pre class="report">${esc(Native.report())}</pre><div class="answer"><button class="primary wide" data-do="copy">Скопировать</button></div>` }),
  storage: () => ({ title: "Данные на телефоне", html: [["cache", "Загруженные посты", "Сохранённое останется", "Очистить"],
    ["reset", "Настройки", "Вернуть как было вначале", "Сбросить"]].map(([k, t, a, b]) =>
    `<div class="setting"><div><strong>${t}</strong><small>${a}</small></div><button class="secondary" data-do="${k}">${b}</button></div>`).join("") }),
  section: (key) => ({ title: SETTINGS[key].title, html: SETTINGS[key].items.map(([k, label, , hint, opts]) => {
    const small = hint ? `<small>${hint}</small>` : "";
    if (opts === "text") return `<label class="setting tall"><strong>${label}</strong>${small}<input data-pref="${k}" value="${esc(prefs[k])}"></label>`;
    if (opts) return `<div class="setting tall"><strong id="l-${k}">${label}</strong>${small}<div class="choice" role="group" aria-labelledby="l-${k}">${Object.entries(opts).map(([v, t]) =>
      `<button data-do="choose" data-key="${k}" data-value="${v}" aria-pressed="${prefs[k] === v}">${t}</button>`).join("")}</div></div>`;
    return `<label class="setting"><span><strong>${label}</strong>${small}</span><input type="checkbox" role="switch" data-pref="${k}" ${prefs[k] ? "checked" : ""}></label>`;
  }).join("") + (key === "updates" ? updateRow() : "") + (key === "browser" ? rowHtml('data-do="link" data-url="https://easylist.to/"', "Списки блокировки", "EasyList и EasyPrivacy, easylist.to") : "") }),
  post: (id) => {
    const t = state.thread?.post?.id === id ? state.thread : { post: state.posts.get(id), comments: [], loading: true };
    return { title: "Пост", html: postHtml(t.post) + `<h2 class="sub">Комментарии</h2>` + t.comments.map((p) => `<div class="comment ${p.net}" data-post="${esc(p.id)}">
      <div class="by"><strong>${esc(p.name)}</strong><span class="time">${ago(p.ts)}</span></div>${textHtml(p.text)}${mediaHtml(p.media)}${extrasHtml(p)}${actsHtml(p)}</div>`).join("") +
      (t.loading ? emptyHtml("Загружаем комментарии") : t.comments.length ? "" : emptyHtml(t.failed ? `Комментарии не загрузились. Откройте пост в ${esc(NETS[t.post.net].name)}.` : "Пока никто не ответил.")) +
      `<div class="answer"><button class="primary wide" data-do="answer" data-id="${esc(id)}">Ответить в ${esc(NETS[t.post.net].name)}</button></div>` };
  },
};

// Оставляем на месте уже показанные посты, чтобы видео не прерывалось, а лента не прыгала.
function patchList(list) {
  const box = $("#list"), screen = $("#screen");
  const barTop = screen.getBoundingClientRect().top;
  const anchor = screen.scrollTop > 60 ? [...box.children].find((el) => el.getBoundingClientRect().bottom > barTop) : null;
  const before = anchor?.getBoundingClientRect().top;
  const old = new Map([...box.children].map((el) => [el.dataset.post, el]));
  let place = box.firstElementChild;
  for (const p of list) {
    const why = state.feed === "me" && prefs.why ? p.why || `Из рекомендаций ${NETS[p.net].name}` : "";
    const { score, ...rest } = p;
    const sig = JSON.stringify([rest, why, prefs.counts]);
    let el = old.get(p.id);
    if (!el || el.sig !== sig) {
      const fresh = document.createRange().createContextualFragment(postHtml(p, why)).firstElementChild;
      fresh.sig = sig;
      if (el) { if (place === el) place = fresh; el.replaceWith(fresh); }
      el = fresh;
    }
    old.delete(p.id);
    if (el === place) place = place.nextElementSibling; else box.insertBefore(el, place);
  }
  old.forEach((el) => { if (el === place) place = place.nextElementSibling; el.remove(); });
  if (anchor) {
    const now = box.querySelector(`[data-post="${CSS.escape(anchor.dataset.post)}"]`);
    if (now) screen.scrollTop += now.getBoundingClientRect().top - before;
  }
  watchVideos();
}

const videoWatcher = new IntersectionObserver((entries) => entries.forEach(({ target: v, intersectionRatio: r }) => {
  const auto = v.dataset.kind === "gif" ? prefs.gifs : prefs.autoplay;
  if (r < 0.2) v.pause();
  else if (r >= 0.6 && auto && v.paused && !v.dataset.touched) { v.muted = true; v.play().catch(() => {}); }
}), { threshold: [0, 0.2, 0.6] });
const watchVideos = () => document.querySelectorAll("#screen video").forEach((v) => videoWatcher.observe(v));

function applyLook() {
  Object.assign($("#phone").dataset, { theme: prefs.theme, size: prefs.size });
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
    : `<div class="tabs" role="group" aria-label="Лента" data-on="${state.feed}"><span class="thumb"></span>${[["subs", "Подписки"], ["me", "Для меня"]].map(([k, t]) =>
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
    if (s.list) patchList(s.list); else watchVideos();
    screen.scrollTop = keepScroll ? state.scroll[key] || 0 : 0;
  }
  $("#nav").hidden = !!route;
  $("#nav").style.setProperty("--i", TABS.findIndex((t) => t[0] === state.tab));
  document.querySelectorAll("#nav button").forEach((b) =>
    b.dataset.to === state.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
}
const onFeed = () => state.tab === "feed" && !current();

// ---------- Загрузка ----------
async function loadFeed(feed) {
  state.lists[feed] = remember(await api(`feed/${feed}`));
  if (onFeed() && state.feed === feed) render();
}
function refresh(force = false) {
  const nets = active();
  if (!nets.length || (!force && Date.now() - (state.fetched[state.feed] || 0) < 5 * 60e3)) return;
  state.fetched[state.feed] = Date.now();
  nets.forEach((n) => { state.busy[n] = true; state.trouble[n] = ""; });
  Native.refresh(state.feed, nets.join(","));
  if (onFeed()) render();
}
async function loadThread(id, loading, failed = false) {
  const t = await api(`post/${encodeURIComponent(id)}`);
  remember([t.post, ...t.comments]);
  if (current()?.name !== "post" || current().arg !== id) return;
  state.thread = { ...t, loading, failed };
  render();
}

// Сообщения от оболочки
const events = {
  feed: ({ net, feed }) => { if (feed === state.feed) state.trouble[net] = ""; return loadFeed(feed); },
  status: ({ net, feed, state: s }) => {
    state.busy[net] = false;
    state.trouble[net] = s === "done" || s === "login" ? "" : s;
    if (s !== "done") state.fetched[feed] = 0; // при следующем открытии ленты попробуем снова
    if (onFeed()) render();
  },
  update: (u) => { state.update = u; if (onFeed() || current()?.arg === "updates") render(); },
  thread: ({ post }) => loadThread(post, false),
  threadDone: ({ post, ok }) => loadThread(post, false, !ok),
  logins: (on) => {
    const added = NET_IDS.some((n) => on[n] && !state.on[n]);
    state.on = on;
    if (!$("#welcome").hidden) showWelcome(welcomeStep, false); else render();
    if (added) refresh(true);
  },
  liked: ({ id, on, ok }) => {
    if (ok) return;
    mark(id, !on);
    toast("Лайк не прошёл. Откройте пост в самой сети.");
  },
};
window.onNative = (name, data) => events[name]?.(data);
// Кнопка «Назад» на телефоне. false — приложение можно свернуть.
window.onBack = () => {
  if (!$("#welcome").hidden) { if (!welcomeStep) return false; showWelcome(welcomeStep - 1); return true; }
  if (!$("#sheet").hidden) { closeSheet(); return true; }
  if (current()) { actions.back(); return true; }
  if (state.tab !== "feed") { actions.tab({ to: "feed" }); return true; }
  return false;
};

// ---------- Выезжающее окно ----------
let lastFocus = null;
function openSheet(html, full = false) {
  if ($("#sheet").hidden) lastFocus = document.activeElement;
  for (const s of ["#sheet", "#shade"]) $(s).getAnimations().forEach((a) => a.cancel());
  $("#sheet").className = full ? "full" : "";
  $("#sheet").innerHTML = html;
  $("#sheet").hidden = $("#shade").hidden = false;
  setInert(true);
  anim($("#sheet"), [{ transform: "translateY(100%)" }, { transform: "none" }], 280);
  anim($("#shade"), [{ opacity: 0 }, { opacity: 1 }], 200);
  $("#sheet").querySelector("textarea, button")?.focus();
}
function closeSheet() {
  setInert(false);
  const hide = () => { $("#sheet").hidden = $("#shade").hidden = true; };
  const out = anim($("#sheet"), [{ transform: "none" }, { transform: "translateY(100%)" }], 200);
  if (out) { anim($("#shade"), [{ opacity: 1 }, { opacity: 0 }], 200); out.onfinish = hide; } else hide();
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
}
const sheetHead = (t) => `<div class="sheethead"><h2>${t}</h2><button class="iconbtn" data-do="close" aria-label="Закрыть">${icon("close")}</button></div>`;
function checkDraft() {
  const len = [...$("#draft").value].length;
  NET_IDS.forEach((n) => {
    const over = len > NETS[n].limit;
    $(`#count-${n}`).textContent = !state.on[n] ? "нужен вход" : over ? `Лишних символов: ${len - NETS[n].limit}` : `${len} из ${NETS[n].limit}`;
    $(`#send-${n}`).disabled = !state.on[n] || !$("#draft").value.trim() || over;
  });
}

// ---------- Действия ----------
const go = (name, arg) => { state.stack.push({ name, arg }); render(false); slide(1); $("#screen").focus(); };
function mark(id, on) {
  for (const p of new Set([state.posts.get(id), ...state.lists.subs, ...state.lists.me, ...state.saved, state.thread?.post, ...(state.thread?.comments || [])]))
    if (p?.id === id && p.liked !== on) { p.liked = on; p.likes = Math.max(0, p.likes + (on ? 1 : -1)); }
  api("liked", { id, on });
  redrawActs(id);
}
function redrawActs(id) {
  document.querySelectorAll(`[data-acts="${CSS.escape(id)}"]`).forEach((el) => { el.outerHTML = actsHtml(state.posts.get(id)); });
}
const actions = {
  tab: async (d) => {
    const dir = Math.sign(TABS.findIndex((t) => t[0] === d.to) - TABS.findIndex((t) => t[0] === state.tab));
    if (!dir && d.to === "feed") { $("#screen").scrollTo({ top: 0, behavior: motion() ? "smooth" : "auto" }); return; }
    if (d.to === "saved") state.saved = remember(await api("saved"));
    state.tab = d.to; render(); slide(dir);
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
  back: () => { state.stack.pop(); render(); slide(-1); },
  open: (d) => {
    if (current()?.name === "post" && current().arg === d.id) return;
    state.thread = null;
    go("post", d.id);
    loadThread(d.id, true);
    Native.openPost(d.id);
  },
  like: (d) => {
    const p = state.posts.get(d.id), on = !p.liked;
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    mark(d.id, on);
    refocus(`[data-acts="${CSS.escape(d.id)}"] .like`);
    if (on) anim($(`[data-acts="${CSS.escape(d.id)}"] .like .icon`), [{ transform: "scale(.6)" }, { transform: "scale(1.35)" }, { transform: "none" }], 340);
    Native.like(d.id, on);
  },
  save: async (d) => {
    const p = state.posts.get(d.id), on = !p.saved;
    await api("save", { id: d.id, on });
    for (const q of [p, ...state.lists.subs, ...state.lists.me, state.thread?.post]) if (q?.id === d.id) q.saved = on;
    redrawActs(d.id);
    refocus(`[data-acts="${CSS.escape(d.id)}"] .save`);
    toast(on ? "Сохранено на телефоне" : "Убрано из сохранённого");
  },
  original: (d) => Native.page(state.posts.get(d.id).net, state.posts.get(d.id).url),
  answer: (d) => Native.reply(d.id),
  link: (d) => Native.open(d.url),
  update: () => { state.updateAsked = true; Native.installUpdate(); },
  checkUpdate: () => Native.checkUpdate(),
  copy: () => { Native.copy(Native.report()); toast("Скопировано"); },
  page: (d) => Native.page(d.net, d.page),
  photo: (d) => openSheet(`<button class="iconbtn viewclose" data-do="close" aria-label="Закрыть">${icon("close")}</button><div class="view"><img src="${esc(d.url)}" alt="${esc(d.alt)}"></div>
    ${d.alt ? `<p>${esc(d.alt)}</p>` : ""}`, true),
  close: closeSheet,
  compose: () => {
    openSheet(sheetHead("Новый пост") + `<textarea id="draft" rows="5" placeholder="Что нового?" aria-label="Текст поста"></textarea>` + NET_IDS.map((n) =>
      `<div class="send ${n}"><small id="count-${n}"></small><button class="primary" id="send-${n}" data-do="publish" data-net="${n}">Открыть в ${esc(NETS[n].name)}</button></div>`).join("") +
      `<p class="note">Откроется страница сети с готовым текстом. Опубликуете вы сами, там же можно добавить фото.</p>`);
    checkDraft();
  },
  publish: (d) => Native.publish(d.net, $("#draft").value.trim()),
  choose: (d) => {
    setPref(d.key, d.value); render();
    if (d.key === "ranker") loadAfterPrefs();
    refocus(`[data-key="${d.key}"][data-value="${d.value}"]`);
  },
  login: (d) => Native.login(d.net),
  logout: async (d) => { Native.logout(d.net); await api("clear", { net: d.net }); await Promise.all([loadFeed("subs"), loadFeed("me")]); toast(`Вы вышли из ${NETS[d.net].name}`); },
  cache: async () => { await api("clear", {}); state.lists = { subs: [], me: [] }; state.fetched = {}; toast("Загруженные посты удалены"); },
  reset: () => { for (const k in DEFAULTS) if (k !== "welcomed") setPref(k, DEFAULTS[k]); render(); toast("Настройки сброшены"); },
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
  if (e.target.tagName === "VIDEO") { e.target.dataset.touched = "1"; return; }
  const post = e.target.closest("[data-post]");
  if (post && !e.target.closest("button, .poll, video") && !String(getSelection())) actions.open({ id: post.dataset.post });
});
document.addEventListener("input", (e) => {
  if (e.target.id === "draft") return checkDraft();
  const k = e.target.dataset.pref;
  if (!k) return;
  setPref(k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  applyLook();
});
// Если картинка не загрузилась, убираем её, под аватаром останется буква.
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.remove(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") window.onBack(); });
$("#screen").addEventListener("scroll", () => {
  const s = $("#screen");
  if (!onFeed() || s.scrollTop + s.clientHeight < s.scrollHeight - 1600 || Date.now() - state.moreAt < 4000 || !active().length || !state.lists[state.feed].length) return;
  state.moreAt = Date.now();
  Native.more(state.feed, active().join(","));
}, { passive: true });

Native.setPrefs(JSON.stringify(prefs));
render();
if (prefs.welcomed) loadFeed(state.feed).then(() => refresh()); else showWelcome(0);
Native.ready();
