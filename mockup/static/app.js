// Макет: посты, лайки и вход живут в памяти страницы. Настройки сохраняются в браузере.
const $ = (s) => document.querySelector(s);
const NAMES = Object.fromEntries(NET_IDS.map((n) => [n, NETS[n].name]));
const { posts, notices, trackers } = window.DEMO;
const LOGINS = "mockup-logins"; // null, пока приветствие не пройдено
function loadLogins() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LOGINS)); } catch { /* хранилище недоступно */ }
  return Object.fromEntries(NET_IDS.map((n) => [n, !!saved?.[n]]));
}
function saveLogins() {
  try { localStorage.setItem(LOGINS, JSON.stringify(state.on)); } catch { /* останется до обновления */ }
}
function welcomed() {
  try { return localStorage.getItem(LOGINS) !== null; } catch { return false; }
}
const state = { tab: "feed", feed: prefs.startTab, stack: [], on: loadLogins(), original: new Set(), scroll: {} };
let nextId = 100;

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const ago = (m) => (m < 1 ? "сейчас" : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`);
const initials = (n) => n.split(" ").map((w) => w[0]).slice(0, 2).join("");
const short = (n) => (n < 1000 ? n : `${(n / 1000).toFixed(1).replace(".", ",")} тыс.`);
const byId = (id) => posts.find((p) => p.id === Number(id));
const current = () => state.stack.at(-1);

function toast(text) {
  $("#toast").textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("show"), 2400);
}

// ---------- Пост ----------
function translated(item, key, auto) {
  if (!item.tr) return `<p class="text">${esc(item.text)}</p>`;
  const show = auto !== state.original.has(key);
  return `<p class="text">${esc(show ? item.tr : item.text)}</p>
    <button class="translate" data-do="translate" data-key="${key}">${show ? `Переведено с ${item.lang}. Показать оригинал` : "Перевести"}</button>`;
}

function mediaHtml(p) {
  const m = p.media;
  if (!m) return "";
  const alt = esc(m.alt || "");
  if (m.type === "photos") return `<div class="photos n${m.scenes.length}">${m.scenes.map((s, i) =>
    `<button data-do="photo" data-id="${p.id}" data-n="${i}" aria-label="Открыть фото ${i + 1}: ${alt}">${SCENES[s]}</button>`).join("")}</div>`;
  if (m.type === "video") return `<button class="clip video ${prefs.autoplay ? "playing" : ""}" data-do="play" aria-label="Видео: ${alt}">
    ${SCENES[m.scenes[0]]}<span class="play"></span><span class="tag">${m.length}${prefs.sound ? ", со звуком" : ", без звука"}</span><span class="progress"></span></button>`;
  if (m.type === "gif") return `<button class="clip gif ${prefs.gifs ? "playing" : ""}" data-do="play" aria-label="Гифка: ${alt}">
    ${SCENES[m.scenes[0]]}<span class="play"></span><span class="tag">GIF</span></button>`;
  if (m.type === "link") return `<button class="linkcard" data-do="link" data-id="${p.id}">${SCENES[m.scenes[0]]}
    <span><strong>${esc(m.title)}</strong><small>${esc(m.host)}</small></span></button>`;
  if (m.type === "quote") return `<div class="quote"><strong>${esc(m.name)}</strong><p>${esc(m.text)}</p></div>`;
  return `<div class="poll">${m.options.map(([label, pct], i) => p.vote === undefined
    ? `<button data-do="vote" data-id="${p.id}" data-n="${i}">${esc(label)}</button>`
    : `<div class="result" style="--pct:${pct}%"><span>${esc(label)}${p.vote === i ? " (ваш голос)" : ""}</span><span>${pct}%</span></div>`).join("")}</div>`;
}

function actsHtml(p) {
  const b = (name, ic, label, n, on) => `<button data-do="${name}" data-id="${p.id}" class="${name}"
    aria-label="${label}${n === null ? "" : ` ${n}`}" ${on === undefined ? "" : `aria-pressed="${!!on}"`}>${icon(ic)}${n === null ? "" : `<span>${short(n)}</span>`}</button>`;
  const likes = p.likes + (p.liked ? 1 : 0);
  return `<div class="acts" data-acts="${p.id}">
    ${b("open", "reply", "Комментарии", p.replies)}
    ${b("repost", "repost", "Репост", p.reposts + (p.reposted ? 1 : 0), p.reposted)}
    ${b("like", "like", "Нравится", prefs.counts ? likes : null, p.liked)}
    ${b("save", "save", p.saved ? "Убрать из сохранённого" : "Сохранить", null, p.saved)}</div>`;
}

function postHtml(p, why) {
  return `<article class="post ${p.net}" data-post="${p.id}">
    <div class="rail"><span class="ava" aria-hidden="true">${esc(initials(p.name))}</span></div>
    <div class="body">
      ${p.repost ? `<p class="meta">Репост: ${esc(p.repost)}</p>` : ""}${why ? `<p class="meta">${esc(why)}</p>` : ""}
      <div class="by"><strong>${esc(p.name)}</strong><span class="net">${NAMES[p.net]}</span><span class="time">${ago(p.mins)}</span></div>
      ${translated(p, `p${p.id}`, prefs.trPosts)}${mediaHtml(p)}${actsHtml(p)}
    </div></article>`;
}

// ---------- Экраны ----------
function feedPosts() {
  const muted = prefs.muted.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean);
  const list = posts.filter((p) => p.feeds.includes(state.feed) && state.on[p.net] && prefs[`show_${p.net}`] &&
    (prefs.reposts || !p.repost) && !muted.some((w) => `${p.text} ${p.tr || ""}`.toLowerCase().includes(w)));
  return list.sort((a, b) => (state.feed === "me" && prefs.ranker === "net" ? b.likes - a.likes : a.mins - b.mins));
}

const emptyHtml = (t) => `<p class="empty">${t}</p>`;
const rowHtml = (attrs, title, about) => `<button class="row" ${attrs}><span><strong>${title}</strong><small>${about}</small></span>${icon("next")}</button>`;

const screens = {
  feed: () => ({ html: NET_IDS.filter((n) => !state.on[n]).map((n) =>
    `<button class="alert" data-do="account" data-net="${n}">Посты из ${NAMES[n]} не загружаются. Войти в аккаунт</button>`).join("") +
    (feedPosts().map((p) => postHtml(p, state.feed === "me" && prefs.why
      ? (prefs.ranker === "local" ? p.why : `Так решил алгоритм ${NAMES[p.net]}`) : "")).join("") ||
      emptyHtml("Здесь пока пусто. Проверьте вход в аккаунты и настройки ленты.")) }),
  notices: () => ({ title: "Уведомления", html: notices.filter((n) => state.on[n.net]).map((n) => `<div class="item ${n.net}">
    <p><strong>${esc(n.who)}</strong> ${esc(n.what)}</p>${n.text ? `<p>${esc(n.text)}</p>` : ""}
    <small><span class="net">${NAMES[n.net]}</span> ${ago(n.mins)}</small></div>`).join("") || emptyHtml("Войдите в аккаунт, чтобы видеть уведомления.") }),
  saved: () => ({ title: "Сохранённое", html: posts.filter((p) => p.saved).map((p) => postHtml(p)).join("") ||
    emptyHtml("Нажмите на закладку под постом, и он появится здесь. Список хранится только на телефоне.") }),
  settings: () => ({ title: "Настройки", html:
    `<div class="promise">${icon("shield")}<p>Приложение не собирает о вас данные: в нём нет телеметрии, рекламы и своего сервера.</p></div>` +
    rowHtml('data-do="go" data-to="accounts"', "Аккаунты", "Вход в X и Threads") +
    Object.entries(SETTINGS).map(([k, s]) => rowHtml(`data-do="go" data-to="section" data-arg="${k}"`, s.title, s.about)).join("") +
    rowHtml('data-do="go" data-to="storage"', "Данные на телефоне", "Кэш, куки, сброс настроек") +
    rowHtml('data-do="welcome"', "Приветствие", "Показать первые экраны ещё раз") }),
  accounts: () => ({ title: "Аккаунты", html: NET_IDS.map((n) => `<div class="setting"><div><strong>${NAMES[n]}</strong>
    <small>${state.on[n] ? "Вход выполнен как @demo_user" : "Вход не выполнен"}</small></div>
    <button class="${state.on[n] ? "secondary" : "primary"}" data-do="account" data-net="${n}">${state.on[n] ? "Выйти" : "Войти"}</button></div>`).join("") +
    `<p class="note">Вы входите на настоящей странице сети. Куки хранятся только на телефоне, «Выйти» удаляет их.</p><p class="note">Другие соцсети появятся в этом же списке в следующих версиях.</p>` }),
  storage: () => ({ title: "Данные на телефоне", html: [["cache", "Кэш фото и видео", "Занимает 148 МБ", "Очистить"],
    ["cookies", "Куки сайтов из браузера", "4 сайта", "Удалить"], ["reset", "Настройки", "Вернуть как было вначале", "Сбросить"]].map(([k, t, a, b]) =>
    `<div class="setting"><div><strong>${t}</strong><small>${a}</small></div><button class="secondary" data-do="${k}">${b}</button></div>`).join("") }),
  section: (key) => ({ title: SETTINGS[key].title, html: SETTINGS[key].items.map(([k, label, , hint, opts]) => {
    const small = hint ? `<small>${hint}</small>` : "";
    if (opts === "text") return `<label class="setting tall"><strong>${label}</strong>${small}<input data-pref="${k}" value="${esc(prefs[k])}"></label>`;
    if (opts) return `<div class="setting tall"><strong id="l-${k}">${label}</strong>${small}<div class="choice" role="group" aria-labelledby="l-${k}">${Object.entries(opts).map(([v, t]) =>
      `<button data-do="choose" data-key="${k}" data-value="${v}" aria-pressed="${prefs[k] === v}">${t}</button>`).join("")}</div></div>`;
    return `<label class="setting"><span><strong>${label}</strong>${small}</span><input type="checkbox" role="switch" data-pref="${k}" ${prefs[k] ? "checked" : ""}></label>`;
  }).join("") }),
  post: (id) => {
    const p = byId(id);
    return { title: "Пост", html: postHtml(p) + `<h2 class="sub">Комментарии</h2>` + (p.comments.map((c, i) => `<div class="comment">
      <strong>${esc(c.name)}</strong>${translated(c, `c${p.id}-${i}`, prefs.trComments)}
      <button class="clike" data-do="clike" data-id="${p.id}" data-n="${i}" aria-pressed="${!!c.liked}" aria-label="Нравится комментарий">${icon("like")}<span>${c.likes + (c.liked ? 1 : 0)}</span></button></div>`).join("") ||
      emptyHtml("Пока никто не ответил.")) +
      `<form class="answer" data-id="${p.id}"><input aria-label="Ваш комментарий" placeholder="Ответить в ${NAMES[p.net]}"><button class="primary">Отправить</button></form>` };
  },
  browser: (id) => {
    const m = byId(id).media;
    const ad = prefs.adblock ? "" : `<div class="ad">Реклама</div>`;
    return { browser: m.host, html: `<div class="page">${SCENES[m.scenes[0]]}<h2>${esc(m.title)}</h2>
      <p>Полвека назад рельсы снимали, чтобы освободить место машинам. Теперь города укладывают их снова: один состав перевозит столько людей, сколько полторы сотни автомобилей.</p>${ad}
      <p>Дороже всего обходятся не вагоны, а перенос труб под улицей. Поэтому первые линии часто ведут там, где рельсы лежали раньше.</p>${ad}
      <p>Это выдуманная статья для макета.</p></div>
      ${prefs.banners ? "" : `<div class="cookiebar">Сайт хочет использовать куки. <strong>Принять всё</strong></div>`}` };
  },
};

const blockedCount = () => trackers.filter((t) => t.mode === "block" && prefs[t.kind === "ad" ? "adblock" : "trackers"]).length;

function render(keepScroll = true) {
  const route = current();
  const key = route ? `${route.name}:${route.arg}` : state.tab === "feed" ? `feed:${state.feed}` : state.tab;
  if ($("#screen").dataset.key) state.scroll[$("#screen").dataset.key] = $("#screen").scrollTop;
  const s = screens[route ? route.name : state.tab](route?.arg);
  const phone = $("#phone");
  phone.dataset.theme = prefs.theme;
  phone.dataset.size = prefs.size;
  phone.classList.toggle("compact", prefs.compact);
  phone.classList.toggle("still", !motion());
  const back = route ? `<button class="iconbtn" data-do="back" aria-label="Назад">${icon("back")}</button>` : "";
  $("#bar").innerHTML = s.browser
    ? `${back}<span class="address">${esc(s.browser)}</span><button class="shield" data-do="shield" aria-label="Защита, заблокировано ${blockedCount()}">${icon("shield")}${blockedCount()}</button>`
    : s.title ? `${back}<h1>${s.title}</h1>`
    : `<div class="tabs" role="group" aria-label="Лента" data-on="${state.feed}"><span class="thumb"></span>${[["subs", "Подписки"], ["me", "Для меня"]].map(([k, t]) =>
      `<button data-do="feed" data-to="${k}" aria-pressed="${state.feed === k}">${t}</button>`).join("")}</div>`;
  $("#screen").innerHTML = s.html;
  $("#screen").dataset.key = key;
  $("#screen").scrollTop = keepScroll ? state.scroll[key] || 0 : 0;
  $("#nav").hidden = !!route;
  $("#nav").style.setProperty("--i", TABS.findIndex((t) => t[0] === state.tab));
  document.querySelectorAll("#nav button").forEach((b) =>
    b.dataset.to === state.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
}

// ---------- Движение ----------
const TABS = [["feed", "home", "Лента"], ["notices", "bell", "Уведомления"], ["compose", "plus", "Новый пост"], ["saved", "save", "Сохранённое"], ["settings", "gear", "Настройки"]];
const motion = () => prefs.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const anim = (el, frames, duration) => (el && motion() ? el.animate(frames, { duration, easing: "cubic-bezier(.2, .8, .3, 1)" }) : null);
const slide = (dir) => dir && anim($("#screen"), [{ transform: `translateX(${dir * 36}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], 240);
const setInert = (on) => { for (const s of ["#bar", "#screen", "#nav"]) $(s).inert = on; };

// Меню создаётся один раз, чтобы подсветка плавно переезжала между кнопками.
$("#nav").innerHTML = `<span class="pill"></span>` + TABS.map(([k, ic, label]) =>
  `<button data-do="${k === "compose" ? k : "tab"}" data-to="${k}" aria-label="${label}">${icon(ic)}</button>`).join("");

// ---------- Выезжающие окна ----------
let lastFocus = null;
function openSheet(html, full = false) {
  const fresh = $("#sheet").hidden;
  if (fresh) lastFocus = document.activeElement;
  for (const s of ["#sheet", "#shade"]) $(s).getAnimations().forEach((a) => a.cancel());
  $("#sheet").className = full ? "full" : "";
  $("#sheet").innerHTML = html;
  $("#sheet").hidden = $("#shade").hidden = false;
  setInert(true);
  if (fresh) {
    anim($("#sheet"), [{ transform: "translateY(100%)" }, { transform: "none" }], 280);
    anim($("#shade"), [{ opacity: 0 }, { opacity: 1 }], 200);
  }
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

function shieldSheet() {
  openSheet(sheetHead("Защита на этом сайте") + `<p class="note">Заблокировано: ${blockedCount()}. Для каждого адреса можно выбрать своё правило.</p>` +
    trackers.map((t, i) => {
      const off = !prefs[t.kind === "ad" ? "adblock" : "trackers"];
      return `<div class="tracker"><strong>${t.host}</strong><small>${off ? "Защита выключена в настройках" : t.what}</small>
      <div class="choice" role="group" aria-label="${t.host}">${[["block", "Блокировать"], ["nocookie", "Без куки"], ["allow", "Разрешить"]].map(([v, l]) =>
        `<button data-do="rule" data-n="${i}" data-value="${v}" aria-pressed="${t.mode === v}" ${off ? "disabled" : ""}>${l}</button>`).join("")}</div></div>`;
    }).join(""));
}

function composeSheet() {
  openSheet(sheetHead("Новый пост") + `<textarea id="draft" rows="5" placeholder="Что нового?" aria-label="Текст поста"></textarea>
    <div class="targets">${NET_IDS.map((n) => `<label class="${n}"><input type="checkbox" id="to-${n}" ${state.on[n] ? "checked" : "disabled"}> ${NAMES[n]} <span id="count-${n}"></span></label>`).join("")}</div>
    <p class="note" id="draft-hint" role="status"></p><button class="primary wide" data-do="publish" id="publish">Опубликовать</button>`);
  checkDraft();
}
function checkDraft() {
  const text = $("#draft").value;
  const len = [...text].length;
  const targets = NET_IDS.filter((n) => $(`#to-${n}`).checked);
  const over = targets.filter((n) => len > NETS[n].limit);
  for (const n of NET_IDS) $(`#count-${n}`).textContent = state.on[n] ? `${len} из ${NETS[n].limit}` : "нужен вход";
  $("#draft-hint").textContent = !targets.length ? "Выберите хотя бы одну сеть."
    : over.length ? `Слишком длинно для ${over.map((n) => NAMES[n]).join(" и ")}. Сократите текст или снимите галочку.` : "";
  $("#publish").disabled = !text.trim() || !targets.length || over.length > 0;
  return targets;
}

// ---------- Действия ----------
const go = (name, arg) => { state.stack.push({ name, arg }); render(false); slide(1); $("#screen").focus(); };
const toggle = (id, field) => {
  const p = byId(id);
  p[field] = !p[field];
  document.querySelectorAll(`[data-acts="${id}"]`).forEach((el) => { el.outerHTML = actsHtml(p); });
  return p[field];
};
const refocus = (sel) => $(sel)?.focus({ preventScroll: true });

const actions = {
  tab: (d) => {
    const dir = Math.sign(TABS.findIndex((t) => t[0] === d.to) - TABS.findIndex((t) => t[0] === state.tab));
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
  },
  welcome: () => showWelcome(0),
  wstep: (d) => showWelcome(Number(d.n)),
  wchoose: (d) => { setPref(d.key, d.value); if (d.key === "startTab") state.feed = d.value; render(); showWelcome(2, false); refocus(`#welcome [data-key="${d.key}"][data-value="${d.value}"]`); },
  wlogin: (d) => { state.on[d.net] = !state.on[d.net]; showWelcome(3, false); refocus(`#welcome [data-net="${d.net}"]`); },
  wdone: () => { saveLogins(); Object.assign(state, { tab: "feed", stack: [] }); render(false); hideWelcome(); },
  go: (d) => go(d.to, d.arg),
  open: (d) => { if (current()?.name !== "post") go("post", d.id); else refocus(".answer input"); },
  back: () => { state.stack.pop(); render(); slide(-1); },
  close: closeSheet,
  compose: composeSheet,
  shield: shieldSheet,
  like: (d) => {
    const on = toggle(d.id, "liked");
    refocus(`[data-acts="${d.id}"] .like`);
    if (on) anim($(`[data-acts="${d.id}"] .like .icon`), [{ transform: "scale(.6)" }, { transform: "scale(1.35)" }, { transform: "none" }], 340);
  },
  repost: (d) => { toggle(d.id, "reposted"); refocus(`[data-acts="${d.id}"] .repost`); },
  save: (d) => { toast(toggle(d.id, "saved") ? "Сохранено на телефоне" : "Убрано из сохранённого"); refocus(`[data-acts="${d.id}"] .save`); },
  clike: (d) => { const c = byId(d.id).comments[d.n]; c.liked = !c.liked; render(); refocus(`.clike[data-n="${d.n}"]`); },
  translate: (d) => { state.original.has(d.key) ? state.original.delete(d.key) : state.original.add(d.key); render(); refocus(`[data-key="${d.key}"]`); },
  play: (d, el) => el.classList.toggle("playing"),
  vote: (d) => { byId(d.id).vote = Number(d.n); render(); },
  photo: (d) => {
    const m = byId(d.id).media, n = Number(d.n), next = (n + 1) % m.scenes.length;
    openSheet(`<button class="iconbtn viewclose" data-do="close" aria-label="Закрыть">${icon("close")}</button><div class="view">${SCENES[m.scenes[n]]}</div>
      <p>${esc(m.alt)}</p>${m.scenes.length > 1 ? `<button class="secondary" data-do="photo" data-id="${d.id}" data-n="${next}">Следующее фото (${n + 1} из ${m.scenes.length})</button>` : ""}`, true);
  },
  link: (d) => (prefs.openIn === "app" ? go("browser", d.id) : toast("Ссылка откроется в другом браузере (макет)")),
  rule: (d) => { trackers[d.n].mode = d.value; render(); shieldSheet(); refocus(`[data-do="rule"][data-n="${d.n}"][data-value="${d.value}"]`); },
  choose: (d) => { setPref(d.key, d.value); render(); refocus(`[data-key="${d.key}"][data-value="${d.value}"]`); },
  account: (d) => {
    const n = d.net;
    if (state.on[n]) { state.on[n] = false; saveLogins(); render(); toast(`Вы вышли из ${NAMES[n]}`); return; }
    openSheet(sheetHead(`Вход в ${NAMES[n]}`) + `<p>В готовом приложении здесь откроется настоящая страница входа ${NAMES[n]}. Пароль вы введёте на ней, а приложение сохранит только куки. В макете вход не нужен.</p>
      <button class="primary wide" data-do="login" data-net="${n}">Показать, как будет после входа</button>`);
  },
  login: (d) => { state.on[d.net] = true; saveLogins(); closeSheet(); render(); toast(`Вход в ${NAMES[d.net]} выполнен (макет)`); },
  cache: () => toast("Кэш очищен (макет)"),
  cookies: () => toast("Куки сайтов удалены (макет)"),
  reset: () => { for (const k in DEFAULTS) setPref(k, DEFAULTS[k]); render(); toast("Настройки сброшены"); },
  publish: () => {
    const targets = checkDraft();
    for (const net of targets) posts.push({ id: nextId++, net, feeds: ["subs"], name: "Вы", user: "demo_user", mins: 0,
      text: $("#draft").value.trim(), likes: 0, reposts: 0, replies: 0, comments: [] });
    closeSheet();
    Object.assign(state, { tab: "feed", feed: "subs", stack: [] });
    render(false);
    $("#screen").scrollTop = 0;
    toast(`Опубликовано в ${targets.map((n) => NAMES[n]).join(" и ")} (макет)`);
  },
};

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-do]");
  if (b) return actions[b.dataset.do](b.dataset, b);
  if (e.target.id === "shade") return closeSheet();
  const post = e.target.closest("[data-post]");
  if (post && !e.target.closest("button, .poll") && current()?.name !== "post" && !String(getSelection())) go("post", post.dataset.post);
});
document.addEventListener("input", (e) => {
  if (e.target.closest("#sheet") && $("#draft")) checkDraft();
  const k = e.target.dataset.pref;
  if (k) setPref(k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  if (k === "compact") $("#phone").classList.toggle("compact", prefs.compact);
  if (k === "motion") $("#phone").classList.toggle("still", !motion());
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = e.target.querySelector("input").value.trim();
  if (!text) return;
  const p = byId(e.target.dataset.id);
  p.comments.push({ name: "Вы", text, likes: 0 });
  p.replies += 1;
  render();
  toast(`Комментарий отправлен в ${NAMES[p.net]} (макет)`);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !$("#welcome").hidden) return;
  if (!$("#sheet").hidden) closeSheet(); else if (current()) actions.back();
});
render();
if (!welcomed()) showWelcome(0);
