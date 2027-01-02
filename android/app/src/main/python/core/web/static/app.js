// Экраны говорят с двумя сторонами: api() — ядро на Python, Native — оболочка Android.
const state = { tab: "feed", feed: prefs.startTab, stack: [], on: { ...openOn(), ...JSON.parse(Native.logins()) }, scroll: {}, posts: new Map(),
  lists: { subs: [], me: [] }, saved: [], thread: null, person: null, notices: [], noticesAt: 0, at: {}, first: {}, asked: "", fresh: { subs: new Set(), me: new Set() }, placed: {}, busy: {}, trouble: {}, until: {}, fetched: {}, cut: {}, whole: {}, update: { state: "", version: "", percent: 0 }, updateAsked: false };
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
const TABS = [["feed", "home", "Лента"], ["reels", "reel", "Рилсы"], ["notices", "bell", "Уведомления"], ["mine", "person", "Мой профиль"], ["saved", "save", "Сохранённое"], ["settings", "gear", "Настройки"]];
const motion = () => prefs.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches;
// stay — остаться в последнем кадре: иначе спрятанное мелькнёт ещё раз, прежде чем исчезнуть
const anim = (el, frames, duration, stay = false) => (el && motion() ? el.animate(frames, { duration, easing: "cubic-bezier(.2, .8, .3, 1)", fill: stay ? "forwards" : "none" }) : null);
// Пока экран едет, тяжёлую перерисовку откладываем, иначе движение дёргается
let moving = Promise.resolve();
function slide(dir, from = 36) {
  if (!dir) return;
  $("#screen").getAnimations().forEach((a) => a.cancel());
  const a = anim($("#screen"), [{ transform: `translateX(${dir * from}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], 220);
  if (a) moving = Promise.race([a.finished.catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
}
// Издалека не пролистываем всю ленту, а подъезжаем с последних двух экранов
function toTop() {
  const s = $("#screen"), near = s.clientHeight * 2;
  if (motion() && s.scrollTop > near) s.scrollTop = near;
  s.scrollTo({ top: 0, behavior: motion() ? "smooth" : "auto" });
}
const setInert = (on) => { for (const s of ["#bar", "#screen", "#nav"]) $(s).inert = on; };
const refocus = (sel) => $(sel)?.focus({ preventScroll: true });

$("#nav").innerHTML = `<span class="pill"></span>` + TABS.map(([k, ic, label]) =>
  `<button data-do="tab" data-to="${k}" aria-label="${label}">${icon(ic)}</button>`).join("");

// ---------- Экраны ----------
const emptyHtml = (t) => `<p class="empty">${t}</p>`;
const rowHtml = (attrs, title, about, ic = "") => `<button class="row" ${attrs}>${ic && `<span class="tile">${icon(ic)}</span>`}<span><strong>${title}</strong><small>${about}</small></span>${icon("next")}</button>`;
const active = () => NET_IDS.filter((n) => state.on[n] && prefs[`show_${n}`]);
const feeding = (feed) => active().filter((n) => NETS[n].feeds.includes(feed));
// Вход был, но больше не действует. Сети, которыми человек не пользуется, не предлагаем
const lost = (n) => !state.on[n] && prefs.joined.includes(n);
function noteJoined() {
  const now = NET_IDS.filter((n) => state.on[n] || prefs.joined.includes(n));
  if (now.length !== prefs.joined.length) setPref("joined", now);
}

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
  if (!NET_IDS.some((n) => state.on[n] || lost(n))) return `<button class="alert" data-do="go" data-to="accounts">Подключите соцсеть, чтобы видеть посты</button>`;
  return NET_IDS.map((n) => {
    const name = esc(NETS[n].name);
    if (!state.on[n]) return lost(n) && n !== "r" ? `<button class="alert" data-do="login" data-net="${n}">Войти в ${name}, чтобы видеть посты</button>` : "";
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

// Кого скрыли из ленты: отсюда можно вернуть
const mutedHtml = () => !prefs.mutedUsers.length ? "" : `<h2 class="sub">Скрытые авторы</h2><div class="card">${prefs.mutedUsers.map((id) =>
  `<div class="setting"><div><strong>${esc(nick(id.split(":")[0], userOf(id)))}</strong><small>${esc(NETS[id.split(":")[0]]?.name || "")}</small></div><button class="secondary" data-do="mute" data-id="${esc(id)}">Вернуть</button></div>`).join("")}</div>`;

const screens = {
  reels: reelsScreen,
  feed: () => {
    const all = visible(state.lists[state.feed]), list = state.feed === "me" ? portion(all) : all;
    const busy = Object.values(state.busy).some(Boolean);
    return { list, html: `<div id="alerts">${updateHtml()}${troubleHtml()}<div id="langbar">${langHtml()}</div></div><div id="list"></div><div class="empty end" id="foot">${busy ? (list.length ? "Загружаем посты" : SKELETON) : list.length ? (isShort() ? endHtml() : "") :
      feeding(state.feed).length ? "Постов пока нет. Нажмите «Обновить»." : active().length ? "У подключённых сетей нет рекомендаций." : "Подключите хотя бы одну соцсеть."}</div>` };
  },
  notices: noticesScreen,
  mine: mineScreen,
  rest: restScreen,
  person: personScreen,
  search: searchScreen,
  saved: () => ({ title: "Сохранённое", html: state.saved.map((p) => postHtml(p)).join("") ||
    emptyHtml("Нажмите на закладку под постом, и он появится здесь. Список хранится только на телефоне.") }),
  settings: () => {
    const on = NET_IDS.filter((n) => state.on[n]);
    const part = (k) => rowHtml(`data-do="go" data-to="section" data-arg="${k}"`, SETTINGS[k].title, esc(SETTINGS[k].about()), SETTINGS[k].icon);
    return { title: "Настройки", html: `<div class="sets"><div class="card">${rowHtml('data-do="go" data-to="accounts"', "Аккаунты", on.length ? `Подключены: ${listed(on)}` : "Подключите, чтобы видеть посты", "person")}</div>` +
      GROUPS.map(([title, keys]) => `<h2 class="sub">${title}</h2><div class="card">${keys.map(part).join("")}</div>`).join("") +
      `<h2 class="sub">Приложение</h2><div class="card">` + part("updates") +
      rowHtml('data-do="go" data-to="storage"', "Данные на телефоне", "Очистить посты и языки, сбросить настройки", "store") +
      rowHtml('data-do="go" data-to="report"', "Диагностика", "Как загружалась лента", "pulse") +
      rowHtml('data-do="welcome"', "Приветствие", "Показать первые экраны ещё раз", "spark") +
      rowHtml('data-do="go" data-to="about"', "О приложении", "Открытый код, лицензия GPL 3.0", "info") + `</div>
      <div class="promise">${icon("shield")}<p>Приложение не собирает о вас данные: в нём нет телеметрии, рекламы и своего сервера.</p></div></div>` };
  },
  about: () => ({ title: "О приложении", html: `<div class="about"><img src="/static/logo.webp" alt="" width="96" height="96"><div><h2>Orbifeed</h2><small>Версия ${esc(Native.version())}</small></div></div>
    <p class="note">Бесплатная программа с открытым исходным кодом. Её можно свободно использовать, изучать, менять и передавать другим на условиях лицензии GNU GPL 3.0. Гарантий нет.</p>
    <button class="row" data-do="link" data-url="${REPO}/blob/main/LICENSE"><span><strong>Лицензия</strong><small>GNU General Public License, версия 3</small></span>${GPL}</button>` +
    rowHtml(`data-do="link" data-url="${REPO}"`, "Исходный код", "github.com/DezFix/orbifeed") + rowHtml(`data-do="link" data-url="${REPO}/issues"`, "Сообщить об ошибке", "Нужен аккаунт GitHub, сообщения видны всем") +
    `<p class="note">Внутри: Python, Flask, Chaquopy, AndroidX, переводчик Bergamot (MPL 2.0) и списки EasyList и EasyPrivacy.</p>` }),
  accounts: () => ({ title: "Аккаунты", html: `<div class="sets"><div class="card">${NET_IDS.map(accountRow).join("")}</div>
    <p class="note">Куки и ключи входа хранятся только на телефоне. «Выйти» удаляет их и загруженные посты этой сети.</p></div>` }),
  sources: sourcesScreen,
  report: () => ({ title: "Диагностика", html: `<div class="full"><p class="note">Журнал последних загрузок. В нём нет имён, постов и паролей. Он никуда не отправляется и стирается при закрытии приложения.</p>
    <pre class="report">${esc(reportText())}</pre><div class="answer"><button class="primary wide" data-do="copy">Скопировать</button></div></div>` }),
  storage: () => ({ title: "Данные на телефоне", html: `<div class="sets"><div class="card">` + [["cache", "Загруженные посты", "Сохранённое останется", "Очистить"],
    ["dropLangs", "Скачанные языки", "Для перевода их придётся скачать снова", "Удалить"], ["reset", "Настройки", "Вернуть как было вначале", "Сбросить"]].map(([k, t, a, b]) =>
    `<div class="setting"><div><strong>${t}</strong><small>${a}</small></div><button class="secondary" data-do="${k}">${b}</button></div>`).join("") + "</div></div>" }),
  section: (key) => ({ title: SETTINGS[key].title, html: `<div class="sets"><div class="card">` + SETTINGS[key].items.filter((i) => !i[0].startsWith?.("show_") || typeof i === "string" || state.on[i[0].slice(5)]).map((item) => {
    if (typeof item === "string") return `</div><h2 class="sub">${item}</h2><div class="card">`;
    const [k, label, , hint, opts] = item;
    const small = hint ? `<small>${hint}</small>` : "";
    if (opts === "text") return `<label class="setting tall"><strong>${label}</strong>${small}<input data-pref="${k}" value="${esc(prefs[k])}"></label>`;
    if (Array.isArray(opts)) return `<label class="setting tall"><strong>${label}</strong>${small}<select data-pref="${k}">${opts.map((v) =>
      `<option value="${v}" ${prefs[k] === v ? "selected" : ""}>${esc(v ? langName(v) : `Как в телефоне: ${langName(PHONE_LANG)}`)}</option>`).join("")}</select></label>`;
    if (opts) return `<div class="setting tall"><strong id="l-${k}">${label}</strong>${small}<div class="choice" role="group" aria-labelledby="l-${k}">${Object.entries(opts).map(([v, t]) =>
      `<button data-do="choose" data-key="${k}" data-value="${v}" aria-pressed="${prefs[k] === v}">${t}</button>`).join("")}</div></div>`;
    return `<label class="setting"><span><strong>${label}</strong>${small}</span><input type="checkbox" role="switch" data-pref="${k}" ${prefs[k] ? "checked" : ""}></label>`;
  }).join("") + "</div>" + (key === "feed" ? mutedHtml() : "") + (key === "updates" ? `<div class="card">` + updateRow() + rowHtml(`data-do="link" data-url="${REPO}/releases"`, "Все версии", "Что менялось, на GitHub") + "</div>" : "") +
    (key === "translate" ? `<p class="note">Каждый новый язык скачивается один раз с сервера Mozilla, тексты никуда не отправляются.</p>${keepHtml()}` : "") + (key === "browser" ? `<div class="card">${rowHtml('data-do="linkSettings"', "Ссылки из других приложений", Native.linksOn() ? "Посты X, Threads, Instagram и Bluesky открываются здесь. Нажмите, чтобы проверить список адресов" : "Сейчас открываются не здесь. Нажмите, чтобы включить", "chain")}</div><div class="card">${rowHtml('data-do="link" data-url="https://easylist.to/"', "Списки блокировки", "EasyList и EasyPrivacy, easylist.to")}</div>` : "") + "</div>" }),
  post: (id) => {
    const t = state.thread?.id === id ? state.thread : { post: state.posts.get(id), comments: [] };
    const net = id.split(":")[0], name = esc(NETS[net].name), busy = visiting.has(id);
    if (!t.post) return { title: "Пост", html: emptyHtml(busy || !state.thread ? "Загружаем пост" : `${name} не показал этот пост. Возможно, он удалён или закрыт. <button class="inline" data-do="again">Повторить</button>`) };
    const before = t.comments.filter((p) => p.ts < t.post.ts), after = t.comments.filter((p) => p.ts >= t.post.ts);
    return { title: "Пост", html: `<div class="full">` + before.map((p) => postHtml(p)).join("") + postHtml(t.post) + (can(net, "reply") ? `<h2 class="sub">Комментарии</h2>` : "") + after.map((p) => `<div class="comment ${p.net}" ${p.flat ? "" : `data-post="${esc(p.id)}"`}>
      <div class="by">${nameHtml(p)}<span class="time">${ago(p.ts)}</span></div>${contentHtml(p)}${!p.flat ? actsHtml(p) : p.likes && prefs.counts ? `<small class="liked">Нравится: ${tiny(p.likes)}</small>` : ""}</div>`).join("") +
      (!can(net, "reply") ? "" : busy ? emptyHtml("Загружаем комментарии") : after.length ? "" : emptyHtml(t.failed ? `Комментарии не загрузились. <button class="inline" data-do="again">Повторить</button>` : "Пока никто не ответил.")) +
      (can(net, "reply") ? `<div class="answer"><button class="primary wide" data-do="answer" data-id="${esc(id)}">Ответить</button></div>` : "") + "</div>" };
  },
};

// Где человек читает: первый видимый пост, его сдвиг от верха и соседи ниже на случай, если сам пост пропадёт
function whereNow() {
  const box = $("#list"), all = box?.children;
  if (!all?.length) return null;
  const top = $("#screen").getBoundingClientRect().top;
  const spots = [...all].slice(firstIndex(), firstIndex() + 20).map((el) => ({ id: el.dataset.post, dy: el.getBoundingClientRect().top - top }));
  return { spots, known: new Set([...all].map((el) => el.dataset.post)) };
}

// Новые посты встают сверху, а экран остаётся на том же посте, даже если вы в самом начале ленты.
// Рисуем не всю ленту, а начало до места чтения и немного дальше. Остальное добавляется при листании.
const STEP = 20;
function patchList(full, at = whereNow()) {
  const box = $("#list"), screen = $("#screen"), feed = state.feed, fresh = state.fresh[feed];
  const order = new Map(full.map((p, i) => [p.id, i]));
  const saved = !state.placed[feed] && prefs.keepPlace && prefs.places[feed];
  at ||= state.at[feed] || (saved ? { spots: [saved] } : null);
  delete state.at[feed];
  if (full.length) state.placed[feed] = true;
  if (screen.scrollTop <= 60) {
    state.cut[feed] = 0; // вернулись наверх
    if (state.first[feed]) at = null; // самая первая загрузка: читать ещё нечего
  }
  const spot = at?.spots.find((s) => order.has(s.id)), stop = spot ? order.get(spot.id) : 0;
  state.cut[feed] = Math.max(state.cut[feed] || STEP, spot ? stop + 1 + STEP : 0);
  const list = full.slice(0, state.cut[feed]);
  const old = new Map([...box.children].map((el) => [el.dataset.post, el]));
  let place = box.firstElementChild;
  list.forEach((p, i) => {
    const why = !prefs.why ? "" : feed === "me" ? p.why || NETS[p.net].why || `Из рекомендаций ${NETS[p.net].name}` : p.why || "";
    const { now, likes, reposts, replies, liked, reposted, saved, ...rest } = p;
    const sig = JSON.stringify([rest, why]), acts = [likes, reposts, replies, liked, reposted, saved, prefs.counts].join();
    let el = old.get(p.id);
    if (!el || el.sig !== sig) {
      const made = document.createRange().createContextualFragment(postHtml(p, why)).firstElementChild;
      Object.assign(made, { sig, acts });
      if (el) { if (place === el) place = made; el.replaceWith(made); }
      el = made;
    } else if (el.acts !== acts) { // изменились только счётчики: снимки и текст не трогаем
      el.acts = acts;
      el.querySelector(":scope > .body > .acts").outerHTML = actsHtml(p);
    }
    if (i < stop && at.known && !at.known.has(p.id)) fresh.add(p.id);
    old.delete(p.id);
    if (el === place) place = place.nextElementSibling; else box.insertBefore(el, place);
  });
  old.forEach((el) => el.remove());
  for (const id of fresh) if (!order.has(id)) fresh.delete(id);
  if (spot) {
    const move = box.children[stop].getBoundingClientRect().top - screen.getBoundingClientRect().top - spot.dy;
    if (Math.abs(move) >= 1) screen.scrollTop += move;
  }
  watchVideos();
  drawFresh();
}

// Дочитали почти до конца нарисованного: рисуем дальше. true — было что рисовать
function growList() {
  const s = $("#screen"), all = visible(state.lists[state.feed]), full = state.feed === "me" ? portion(all) : all, cut = state.cut[state.feed] || STEP;
  if (cut >= full.length) return false;
  if (s.scrollTop + s.clientHeight > s.scrollHeight - 2400) { state.cut[state.feed] = cut + STEP; patchList(full); }
  return true;
}

// ---------- Место в ленте ----------
// Кнопка показывает, сколько непрочитанного выше.
function drawFresh() {
  const n = onFeed() ? state.fresh[state.feed].size : 0;
  const b = $("#fresh"), text = n ? `${icon("up")}<span>Новых: ${n}</span>` : "";
  if (b.html === text) return;
  b.html = text;
  if (n) b.innerHTML = text;
  if (n && b.hidden) anim(b, [{ transform: "translate(-50%, -16px)", opacity: 0 }, { transform: "translate(-50%, 0)", opacity: 1 }], 220);
  b.hidden = !n;
}
function firstIndex() {
  const all = $("#list").children, top = $("#screen").getBoundingClientRect().top + 1;
  let a = 0, b = all.length - 1;
  while (a < b) { const m = (a + b) >> 1; if (all[m].getBoundingClientRect().bottom > top) b = m; else a = m + 1; }
  return a;
}
const firstVisible = () => $("#list")?.children[firstIndex()];
function readPlace() {
  const el = firstVisible(), fresh = state.fresh[state.feed];
  if (!el) return;
  if (fresh.size) { for (let x = el; x; x = x.nextElementSibling) fresh.delete(x.dataset.post); drawFresh(); }
  const place = $("#screen").scrollTop < 60 ? null : { id: el.dataset.post, dy: Math.round(el.getBoundingClientRect().top - $("#screen").getBoundingClientRect().top) };
  if (JSON.stringify(place) !== JSON.stringify(prefs.places[state.feed] ?? null)) savePlaces({ ...prefs.places, [state.feed]: place });
}
const videoWatcher = new IntersectionObserver((entries) => entries.forEach(({ target: v, intersectionRatio: r }) => {
  const auto = (v.dataset.kind === "gif" ? prefs.gifs : prefs.autoplay) && !Native.saver(); // в режиме экономии заряда — только по нажатию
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
  document.documentElement.dataset.theme = themeNow();
  $("#phone").classList.toggle("compact", prefs.compact);
  $("#phone").classList.toggle("still", !motion());
}

// Шапку меняем, только если она другая: иначе обрываются движение вкладки и вращение значка
function drawBar(html) {
  const bar = $("#bar");
  if (bar.html !== html) { bar.html = html; bar.innerHTML = html; }
  const tabs = bar.querySelector(".tabs");
  if (!tabs) return;
  tabs.dataset.on = state.feed;
  tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.to === state.feed));
  const spin = bar.querySelector(".refresh"), busy = Object.values(state.busy).some(Boolean);
  if (busy || prefs.motion === false || document.hidden) spin.classList.toggle("busy", busy);
  else if (spin.classList.contains("busy")) spin.addEventListener("animationiteration", () => { if (!Object.values(state.busy).some(Boolean)) spin.classList.remove("busy"); }, { once: true });
}
function render(keepScroll = true) {
  const route = current(), screen = $("#screen");
  const key = route ? `${route.name}:${route.arg}` : state.tab === "reels" ? `reels:${reels.kind}` : state.tab === "feed" ? `feed:${state.feed}` : state.tab;
  const same = screen.dataset.key === key;
  const at = $("#list") ? whereNow() : null; // до любых перемен на экране
  if (screen.dataset.key) state.scroll[screen.dataset.key] = screen.scrollTop;
  if (!same && screen.dataset.key?.startsWith("reels")) reelsLeave();
  if (!same && at) state.at[screen.dataset.key.slice(5)] = at;
  const s = screens[route ? route.name : state.tab](route?.arg);
  applyLook();
  const back = route ? `<button class="iconbtn" data-do="back" aria-label="Назад">${icon("back")}</button>` : "";
  drawBar(s.title ? `${back}<h1>${s.title}</h1>`
    : `<button class="iconbtn" data-do="search" aria-label="Поиск">${icon("search")}</button><div class="tabs" role="group" aria-label="Лента" ><span class="thumb"></span>${[["subs", "Подписки"], ["me", "Для меня"]].map(([k, t]) =>
      `<button data-do="feed" data-to="${k}">${t}</button>`).join("")}</div>
      <button class="iconbtn refresh" data-do="refresh" aria-label="Обновить">${icon("refresh")}</button>`);
  $("#bar").hidden = !!s.start;
  screen.classList.toggle("reelbox", !!s.start);
  if (s.patch && same) s.patch();
  else if (s.list && same) {
    const fresh = document.createRange().createContextualFragment(s.html);
    for (const id of ["#alerts", "#foot"]) {
      const now = $(id), next = fresh.querySelector(id).innerHTML;
      if (now.html !== next) { now.innerHTML = next; now.html = next; }
    }
    patchList(s.list, at || undefined);
  } else {
    screen.innerHTML = s.html;
    screen.dataset.key = key;
    screen.scrollTop = !s.list && keepScroll ? state.scroll[key] || 0 : 0;
    if (s.list) patchList(s.list); else if (s.start) { s.start(); watchTexts(); } else watchVideos();
  }
  drawFresh();
  $("#nav").hidden = !!route;
  // Вкладка рилсов есть только у тех, кто вошёл в Instagram
  const tabs = TABS.filter((t) => t[0] !== "reels" || hasReels());
  $("#nav [data-to=reels]").hidden = tabs.length < TABS.length;
  $("#nav").style.setProperty("--n", tabs.length);
  $("#nav").style.setProperty("--i", tabs.findIndex((t) => t[0] === state.tab));
  document.querySelectorAll("#nav button").forEach((b) =>
    b.dataset.to === state.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
}
const onFeed = () => state.tab === "feed" && !current();

// ---------- Загрузка ----------
async function loadFeed(feed) {
  // Каждый раз просим с запасом, иначе догруженные посты не попадут в список. Чтобы найти место чтения, сразу берём больше
  let n = Math.max(!state.placed[feed] && prefs.keepPlace && prefs.places[feed] ? 300 : 100, state.lists[feed].length + 60), list;
  for (;;) {
    if (feed === "subs" && isShort()) {
      const [main, more] = await Promise.all([api(`feed/subs?part=main&n=${n}`), api("rest")]);
      list = main;
      picked.count = more.count;
    } else list = await api(`feed/${feed}?n=${n}`);
    const here = (onFeed() && state.feed === feed && $("#list") && whereNow()) || state.at[feed] || { spots: [!state.placed[feed] && prefs.keepPlace && prefs.places[feed]].filter(Boolean) };
    // Нового пришло столько, что место чтения не поместилось: берём больше
    if (!here.spots.length || list.length < n || n >= 1500 || list.some((p) => p.id === here.spots[0].id)) break;
    n = Math.min(1500, n * 3);
  }
  await moving;
  if (onFeed() && state.feed === feed) await calm();
  if (!list.length && !state.lists[feed].length) state.first[feed] = true;
  if (feed === "me") list = steady(state.lists.me, list);
  remember(list);
  state.lists[feed] = list;
  state.whole[feed] = list.length < n; // в хранилище больше ничего нет
  if (onFeed() && state.feed === feed) render();
}
// Пока лента летит под пальцем, её не перестраиваем: прокрутка оборвалась бы. Ждём остановки, но не дольше трёх секунд
async function calm() {
  for (let i = 0; i < 20 && Date.now() - scrolledAt < 250; i++) await new Promise((r) => setTimeout(r, 150));
}
// «Для меня» пересчитывается после каждого лайка. Уже показанные посты оставляем в том же порядке, иначе лента прыгает под рукой
function steady(old, list) {
  const now = new Map(list.map((p) => [p.id, p])), known = new Set(old.map((p) => p.id)), after = new Map([["", []]]);
  let last = "";
  for (const p of list) if (known.has(p.id)) after.set(last = p.id, []); else after.get(last).push(p);
  return [...after.get(""), ...old.filter((p) => now.has(p.id)).flatMap((p) => [now.get(p.id), ...after.get(p.id)])];
}
function refresh(force = false) {
  const nets = feeding(state.feed);
  if (!nets.length || (!force && Date.now() - (state.fetched[state.feed] || 0) < (Native.saver() ? 30 : 10) * 60e3)) return;
  state.fetched[state.feed] = Date.now();
  paging.delete(state.feed);
  nets.forEach((n) => { state.busy[n] = true; if (!stopped(n)) state.trouble[n] = ""; });
  Nets.refresh(state.feed, nets);
  if (onFeed()) render();
}
async function loadThread(id, failed = false) {
  const t = await api(`post/${encodeURIComponent(id)}`);
  await moving;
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
  if (isMyList(what)) return drawMine([what.split(":")[0]]);
  if (kind === "@" && state.tab === "mine" && !current() && isMe(what)) return drawMine([what.split(":")[0]]);
  return kind === "@" ? loadPerson(what, failed) : kind === "!" ? loadNotices() : kind === "?" ? loadFound() : loadThread(what, failed);
}

// Сообщения от оболочки
const pauseTimers = {};
const events = {
  covered: ({ on }) => { reels.covered = on; if (on) reelPause(); else reelPlay(); },
  feed: ({ net, feed }) => { if (feed === "reels" || (feed === "subs" && onReels())) soon("reels", () => loadReels(feed === "reels" ? "me" : "subs"));
    if (feed === "reels") return;
    if (feed === state.feed && !stopped(net)) state.trouble[net] = "";
    if (feed === "subs" && isShort() && state.lists.subs.length) return; // новое появится после отбора, до него рисовать нечего
    return soon(feed, () => loadFeed(feed)); },
  status: async ({ net, feed, state: s }) => {
    await loading.get(feed);
    if (reelsStatus({ net, feed, state: s })) return;
    state.busy[net] = false;
    state.trouble[net] = s === "done" || s === "login" ? "" : s;
    if (s !== "done") state.fetched[feed] = 0; // при следующем открытии ленты попробуем снова
    const left = Object.values(state.busy).filter(Boolean).length;
    if (feed === "subs" && isShort()) await pickAfter(left);
    if (!left) {
      state.first[feed] = false;
      // Человек сам нажал «Обновить» и должен увидеть ответ, даже если нового нет
      if (state.asked === feed && onFeed() && state.feed === feed && !state.fresh[feed].size && feeding(feed).every((n) => !state.trouble[n])) toast("Новых постов пока нет");
      state.asked = "";
    }
    if (onFeed()) { render(); maybeMore(); }
  },
  paused: ({ net, state: s, until }) => {
    Object.assign(state, { trouble: { ...state.trouble, [net]: s }, until: { ...state.until, [net]: until } });
    if (onFeed() || onReels()) render(); else if (s) toast(stopText(net));
    clearTimeout(pauseTimers[net]);
    const again = () => { state.fetched = {}; if (onFeed() && !document.hidden) refresh(); };
    if (!s) again(); // проверка пройдена
    else if (s === "limited") pauseTimers[net] = setTimeout(again, until - Date.now() + 1000);
  },
  look: ({ dark }) => { systemDark = dark; applyLook(); },
  update: (u) => {
    const same = state.update.state === u.state;
    state.update = u;
    // Проценты идут часто: в окне меняем только строку и полоску, ленту из-за них не перерисовываем
    if ($("#updatebox")) drawUpdate(); else offerUpdate();
    if ((onFeed() && (!same || (state.updateAsked && $("#sheet").hidden))) || current()?.arg === "updates") render();
  },
  moreDone: async ({ what }) => {
    await loading.get(what);
    if (await reelsMoreDone(what)) return;
    const p = paging.get(what);
    if (!p?.busy || --p.wait > 0) return;
    clearTimeout(p.timer);
    p.busy = false;
    if (what === "subs" && isShort()) return deeperDone();
    p.empty = countOf(what) > p.len ? 0 : p.empty + 1;
    if (what === "me" && isShort()) {
      if (!nextPortion() && !nextPortion(true)) toast("Соцсети пока не прислали ничего нового");
      p.end = false;
      return onFeed() && render();
    }
    if (p.empty >= 2) { p.end = true; if (what === "me" && !countOf(what)) toast("Соцсети пока не прислали ничего нового"); if (!what.includes(":")) setTimeout(() => paging.delete(what), 60e3); }
    if (current()?.arg === what || (isMyList(what) && state.tab === "mine" && !current())) render();
    maybeMore();
  },
  thread: ({ post }) => soon(post, () => loadAny(post, false)),
  threadDone: ({ post, ok }) => { visiting.delete(post); if (ok) visited.set(post, Date.now()); if (!ok && state.tab === "mine" && !current() && isMe(baseOf(post))) mineFailed(post).then(render); return loadAny(post, !ok).then(() => maybeMore()); },
  logins: (on) => {
    const added = NET_IDS.some((n) => on[n] && !state.on[n]);
    state.on = { ...state.on, ...on }; // оболочка знает только о своих сетях
    noteJoined();
    if (!$("#welcome").hidden) showWelcome(welcomeStep, false); else render();
    if (added) refresh(true);
  },
  me: gotMe,
  found: foundMe,
  // Ссылка из другого приложения
  link: ({ url }) => {
    if (!url) return toast("В этом тексте нет ссылки");
    if (view.open) closeViewer();
    if (!$("#sheet").hidden) closeSheet();
    actions.link({ url });
  },
  acted: (r) => {
    if (r.kind === "send") return sent(r);
    if (r.ok) return;
    const net = r.id.split(":")[0];
    ({ like: mark, repost: markRepost, follow: setFollow })[r.kind](r.id, !r.on);
    const name = NETS[r.id.split(":")[0]].name, what = { like: "Лайк", repost: "Репост", follow: "Подписка" }[r.kind];
    toast(r.paused && stopped(net) ? stopText(net) : r.clicked ? `${name} не подтвердил действие «${what}». Проверьте позже.` : `${name}: действие «${what}» не прошло, попробуйте ещё раз`);
  },
  // Сервер Mastodon вернул человека в приложение
  auth: async ({ url }) => { const r = await askNet("m", "finish", { url }); toast(r.ok ? "Вы вошли в Mastodon" : r.text || "Войти не получилось. Попробуйте ещё раз"); },
  savedFile: ({ ok }) => toast(ok ? "Сохраняем в «Загрузки»" : "Не получилось сохранить файл"),
};
window.onNative = (name, data) => events[name]?.(data);
// Кнопка «Назад» на телефоне. false — приложение можно свернуть.
window.onBack = () => {
  if (view.open) { closeViewer(); return true; }
  if (!$("#sheet").hidden) { closeSheet(); return true; }
  if (!$("#welcome").hidden) { if (!welcomeStep) return false; showWelcome(welcomeStep - 1); return true; }
  if (current()) { actions.back(); return true; }
  if (state.tab !== "feed") { actions.tab({ to: "feed" }); return true; }
  return false;
};

// ---------- Новая версия ----------
function updateBox() {
  const { version, notes } = state.update;
  return `<div class="uhead"><img src="/static/logo.webp" alt="" width="56" height="56"><div><h2>Orbifeed ${esc(version)}</h2><small>${notes?.length ? "Что нового" : "Вышла новая версия"}</small></div></div>
    ${notes?.length ? `<ul class="news" tabindex="0" aria-label="Что нового">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <div class="ufoot"><p class="note" role="status" id="uline"></p><div class="ubar" id="ubar"><i></i></div>
      <button class="primary wide" data-do="update" id="ugo">Обновить</button><button class="secondary wide" data-do="updateLater" id="ulater"></button></div>`;
}
function drawUpdate() {
  const { state: s, percent } = state.update, busy = s === "installing" || (state.updateAsked && s === "loading");
  $("#uline").textContent = s === "installing" ? "Устанавливаем. Приложение закроется, откройте его снова." : s === "loading" ? `Скачиваем: ${percent}%` : s === "failed" ? "Не установилось. Попробуйте ещё раз." : s === "found" ? "Нужно скачать около 40 МБ." : "Уже скачано.";
  $("#ubar").classList.toggle("on", busy);
  $("#ubar i").style.transform = `scaleX(${s === "installing" ? 1 : (percent || 0) / 100})`;
  $("#ugo").disabled = busy;
  $("#ulater").textContent = busy ? "Скрыть" : "Позже";
}
function showUpdate() { openSheet(`<div id="updatebox">${updateBox()}</div>`, true); drawUpdate(); }
// Окно появляется само, но не поверх другого окна и не чаще раза в сутки для одной версии
function offerUpdate() {
  const { state: s, version } = state.update, later = prefs.updateLater;
  if (!["found", "ready", "loading"].includes(s) || !version || state.offered === version) return;
  if (later?.version === version && Date.now() - later.at < 864e5) return;
  clearTimeout(offerUpdate.timer);
  if (!$("#sheet").hidden || !$("#welcome").hidden || view.open || document.activeElement?.matches("input, textarea")) { offerUpdate.timer = setTimeout(offerUpdate, 3000); return; }
  // Пока грузится лента, телефон занят и окно выезжало бы рывками. Ждём, но не дольше 15 секунд
  offerUpdate.since ||= Date.now();
  if (Object.values(state.busy).some(Boolean) && Date.now() - offerUpdate.since < 15e3) { offerUpdate.timer = setTimeout(offerUpdate, 700); return; }
  state.offered = version;
  showUpdate();
}

// Один раз предлагаем открывать ссылки сетей здесь: Android разрешает это только самому человеку
function offerLinks() {
  if (prefs.linksAsked || !prefs.welcomed || Native.linksOn()) return;
  if (!$("#sheet").hidden || !$("#welcome").hidden || view.open || !onFeed() || Object.values(state.busy).some(Boolean)) return void setTimeout(offerLinks, 5000);
  setPref("linksAsked", true);
  openSheet(`${sheetHead("Открывать ссылки здесь?")}<p>Посты из X, Threads, Instagram и Bluesky, которые вам присылают, могут открываться сразу в Orbifeed.</p>
    <p>На следующем экране включите открытие ссылок и отметьте нужные адреса. Если установлено приложение самой сети, в его настройках открытие ссылок нужно выключить.</p>
    <button class="primary wide" data-do="linkSettings">Открыть настройки</button><button class="secondary wide" data-do="close">Не сейчас</button>`);
}

// ---------- Выезжающее окно ----------
let lastFocus = null;
// middle — окно по центру: появляется на месте, а не выезжает снизу
const UNDER = [{ transform: "translateY(100%)" }, { transform: "none" }], MIDDLE = [{ transform: "scale(.94)", opacity: 0 }, { transform: "none", opacity: 1 }];
function openSheet(html, middle = false) {
  if ($("#sheet").hidden) lastFocus = document.activeElement;
  for (const s of ["#sheet", "#shade"]) $(s).getAnimations().forEach((a) => a.cancel());
  $("#sheet").innerHTML = html;
  $("#sheet").classList.toggle("middle", middle);
  $("#sheet").hidden = $("#shade").hidden = false;
  $("#sheet").scrollTop = 0;
  setInert(true);
  anim($("#sheet"), middle ? MIDDLE : UNDER, middle ? 200 : 280);
  anim($("#shade"), [{ opacity: 0 }, { opacity: 1 }], 200);
  ($("#sheet textarea") || $("#sheet input[name]") || $("#sheet button"))?.focus({ preventScroll: true });
}
function closeSheet() {
  setInert(!$("#welcome").hidden); // окно могло открыться поверх приветствия
  const hide = () => { $("#sheet").hidden = $("#shade").hidden = true; $("#sheet").innerHTML = ""; };
  const out = anim($("#sheet"), [...($("#sheet").classList.contains("middle") ? MIDDLE : UNDER)].reverse(), 200, true), dim = out && anim($("#shade"), [{ opacity: 1 }, { opacity: 0 }], 200, true);
  if (out) out.onfinish = () => { hide(); out.cancel(); dim.cancel(); }; else hide();
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
}
const sheetHead = (t) => `<div class="sheethead"><h2>${t}</h2><button class="iconbtn" data-do="close" aria-label="Закрыть">${icon("close")}</button></div>`;

// ---------- Действия ----------
const go = (name, arg) => { state.stack.push({ name, arg }); render(false); slide(1); $("#screen").focus(); };
const copies = (id) => new Set([state.posts.get(id), ...state.lists.subs, ...state.lists.me, ...state.saved, state.thread?.post, ...(state.thread?.comments || []),
  ...(state.person?.posts || []), ...search.posts, ...rest.list, ...reels.lists.subs, ...reels.lists.me].filter((p) => p?.id === id));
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
  document.querySelectorAll(`[data-racts="${CSS.escape(id)}"]`).forEach((el) => { el.innerHTML = reelActs(state.posts.get(id)); });
}
const actions = {
  ...viewerActions,
  ...peopleActions,
  ...netActions,
  ...mineActions,
  ...mainActions,
  ...reelsActions,
  translate: (d) => translateId(d.id),
  getLang: (d) => downloadLang(d.id, d.pairs.split(",")),
  getLangs: () => { const ask = [...tr.ask]; tr.ask.clear(); ask.forEach((l) => fetchLang(l, true)); },
  keepLang: (d) => { tr.shown.clear(); setPref("keepLangs", prefs.keepLangs.includes(d.lang) ? prefs.keepLangs.filter((l) => l !== d.lang) : [...prefs.keepLangs, d.lang]); render(); },
  dropLangs: async () => { await fetch("/api/langs", { method: "DELETE" }); resetEngine(); changeLang(); toast("Скачанные языки удалены"); },
  fresh: () => { if (state.feed === "me") { picked.end = ""; render(); } state.fresh[state.feed].clear(); drawFresh(); toTop(); },
  tab: async (d) => {
    const dir = Math.sign(TABS.findIndex((t) => t[0] === d.to) - TABS.findIndex((t) => t[0] === state.tab));
    if (!dir && d.to === "feed") return toTop();
    if (!dir && d.to === "reels") return reelsRefresh();
    if (d.to === "saved") state.saved = remember(await api("saved"));
    state.tab = d.to; render(); slide(dir);
    if (d.to === "mine") loadMine();
    if (d.to === "reels") openReels();
    if (d.to === "notices") {
      if (Date.now() - state.noticesAt > 60e3) { state.noticesAt = Date.now(); NET_IDS.filter((n) => state.on[n] && NETS[n].own_notices).forEach((n) => visit(`${n}:!`)); }
      loadNotices();
    }
    anim($(`#nav [data-to="${d.to}"] .icon`), [{ transform: "scale(.7)" }, { transform: "scale(1.18)" }, { transform: "none" }], 320);
  },
  feed: (d, from) => {
    if (state.feed === d.to) return;
    state.feed = d.to; render();
    slide(d.to === "me" ? 1 : -1, from);
    if (!from) refocus(`#bar [data-to="${d.to}"]`);
    loadFeed(d.to).then(() => refresh());
  },
  refresh: () => { state.asked = state.feed; refresh(true); },
  go: (d) => go(d.to, d.arg),
  back: (d, from) => {
    state.stack.pop(); render(); slide(-1, from);
    const route = current();
    if (route?.name === "post") loadThread(route.arg);
    if (route?.name === "person") loadPerson(route.arg);
  },
  again: () => { paging.delete(current().arg); visit(current().arg, state.posts.get(current().arg)?.url); render(); },
  open: (d) => {
    if (current()?.name === "post" && current().arg === d.id) return;
    if (!$("#sheet").hidden) closeSheet();
    state.thread = null;
    lookEnd();
    signal("open", d.id);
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
    if (on) anim($(`:is([data-acts="${CSS.escape(d.id)}"], [data-racts="${CSS.escape(d.id)}"]) .like .icon`), [{ transform: "scale(.6)" }, { transform: "scale(1.35)" }, { transform: "none" }], 340);
    Nets.act("like", d.id, on);
  },
  repost: (d) => {
    const p = state.posts.get(d.id);
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    openSheet(sheetHead(p.reposted ? "Убрать репост?" : "Сделать репост?") + `<p class="meta">${esc(p.name)}: ${esc(p.text.slice(0, 140))}</p>
      <button class="primary wide" data-do="repostNow" data-id="${esc(d.id)}">${p.reposted ? "Убрать репост" : `Репост в ${esc(NETS[p.net].name)}`}</button>`);
  },
  repostNow: (d) => { const on = !state.posts.get(d.id).reposted; closeSheet(); markRepost(d.id, on); Nets.act("repost", d.id, on); },
  more: (d) => {
    const p = state.posts.get(d.id), id = esc(d.id), who = personId(p), t = TEXTS.get(d.id);
    const line = (attrs, ic, text) => `<button class="line" ${attrs}>${icon(ic)}<span>${text}</span></button>`;
    openSheet(sheetHead("Пост") + line(`data-do="share" data-url="${esc(p.url)}"`, "out", "Поделиться ссылкой") + line(`data-do="copyLink" data-url="${esc(p.url)}"`, "copy", "Скопировать ссылку") +
      (t && isForeign(t) ? line(`data-do="menuTranslate" data-id="${id}"`, "translate", isTranslated(d.id, t) ? "Показать оригинал" : "Перевести") : "") +
      line(`data-do="person" data-id="${esc(who)}"`, "person", `Страница: ${esc(p.name)}`) +
      line(`data-do="taste" data-kind="more" data-id="${id}"`, "spark", "Больше такого") + line(`data-do="taste" data-kind="less" data-id="${id}"`, "sliders", "Меньше такого") +
      line(`data-do="mute" data-id="${esc(who)}"`, "close", prefs.mutedUsers.includes(who.toLowerCase()) ? "Вернуть автора в ленту" : "Скрыть автора из ленты") +
      line(`data-do="original" data-id="${id}"`, "next", `Открыть на сайте ${esc(NETS[p.net].name)}`));
  },
  share: (d) => { if (!$("#sheet").hidden) closeSheet(); Native.share(d.url); },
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
  original: (d) => closeSheet() || Nets.page(state.posts.get(d.id).net, state.posts.get(d.id).url),
  link: (d) => {
    const own = inApp(d.url);
    if (own && !state.on[own.net]) return Native.open(d.url); // без входа сеть покажет только свою страницу
    if (own?.post) return actions.open({ id: own.post, url: d.url });
    if (own?.person) return actions.person({ id: own.person });
    Native.open(d.url);
  },
  update: () => {
    state.updateAsked = true;
    if ($("#updatebox")) drawUpdate(); else showUpdate();
    Native.installUpdate();
  },
  updateLater: () => { setPref("updateLater", { version: state.update.version, at: Date.now() }); closeSheet(); },
  linkSettings: () => { closeSheet(); Native.linkSettings(); },
  checkUpdate: () => Native.checkUpdate(),
  copy: () => { Native.copy(reportText()); toast("Скопировано"); },
  page: (d) => Native.page(d.net, d.page),
  close: closeSheet,
  choose: (d) => {
    setPref(d.key, d.value); render();
    if (d.key === "ranker") loadAfterPrefs();
    if (d.key === "pace") { paging.clear(); picked.end = ""; loadFeed("subs"); }
    refocus(`[data-key="${d.key}"][data-value="${d.value}"]`);
  },
  login: (d) => (isOpen(d.net) ? openLogin(d.net) : Native.login(d.net)),
  logout: async (d) => {
    setPref("joined", prefs.joined.filter((n) => n !== d.net));
    setPref("me", { ...prefs.me, [d.net]: undefined });
    delete mine.got[d.net];
    if (isOpen(d.net)) await askNet(d.net, "logout"); else Native.logout(d.net); state.busy[d.net] = false; visited.clear(); forgetReels(); Native.clearPictures(); await api("clear", { net: d.net }); await Promise.all([loadFeed("subs"), loadFeed("me")]); toast(`Вы вышли из ${NETS[d.net].name}`); },
  cache: async () => { visited.clear(); forgetReels(); Native.clearPictures(); await api("clear", {}); state.lists = { subs: [], me: [] }; state.at = {}; state.fetched = {}; toast("Загруженные посты удалены"); },
  reset: () => { for (const k in DEFAULTS) if (!["welcomed", "joined", "places", "mutedUsers", "me"].includes(k)) setPref(k, DEFAULTS[k]); changeLang(); render(); toast("Настройки сброшены"); },
  welcome: () => showWelcome(0),
  wstep: (d) => showWelcome(Number(d.n)),
  wchoose: (d) => { setPref(d.key, d.value); if (d.key === "startTab") state.feed = d.value; applyLook(); showWelcome(2, false); refocus(`#welcome [data-key="${d.key}"][data-value="${d.value}"]`); },
  wdone: () => { setPref("welcomed", true); Object.assign(state, { tab: "feed", stack: [] }); render(false); hideWelcome(); loadFeed(state.feed).then(() => refresh()); },
};
const reportText = () => `${Native.report()}${netLog.length ? `\n${netLog.join("\n")}` : ""}`;
const loadAfterPrefs = () => setTimeout(() => { state.lists.me = []; delete state.at.me; loadFeed("me"); }, 400);

document.addEventListener("click", (e) => {
  if (Date.now() - swipedAt < 300) return; // это был жест, а не нажатие
  const b = e.target.closest("[data-do]");
  if (b) return actions[b.dataset.do](b.dataset, undefined, b);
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
  if (onFeed()) return feeding(state.feed).length && state.lists[state.feed].length ? [[state.feed, feeding(state.feed).join(",")]] : null;
  const r = current();
  // Список X приходит частями, остальные сети отдают его сразу
  if (!r && state.tab === "mine") return showing().filter((n) => !isOpen(n) && mine.got[n]?.people.length && !mine.got[n].guess).map((n) => [myList(n), n]);
  if (r?.name === "person" && state.person?.posts.length) return [[r.arg, r.arg.split(":")[0]]];
  if (r?.name === "post" && state.thread?.id === r.arg && state.thread.comments.length) return [[r.arg, r.arg.split(":")[0]]];
  if (r?.name === "search" && search.text) return searchKeys().map((k) => [k, k.split(":")[0]]);
  return null;
}
// Догрузка повторяется, пока до конца списка близко и сеть присылает новое. Два пустых ответа подряд — посты кончились.
const paging = new Map(); // что листаем -> { busy, wait, len, empty, end }
const countOf = (what) => (isMyList(what) ? mine.got[what.split(":")[0]]?.people || [] : what === "me" ? state.lists.me.filter((p) => p.now) : !what.includes(":") ? state.lists[what] : what.includes(":?") ? [...search.people, ...search.posts] : state.thread?.id === what ? state.thread.comments : state.person?.id === what ? state.person.posts : []).length;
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
  if (onFeed() && isShort() && !force) return; // у ленты есть конец: дальше только по кнопке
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
    const nets = all.split(",").filter((n) => !stopped(n));
    if (!nets.length) continue;
    const p = paging.get(what) || { empty: 0 };
    if (p.busy || p.end || visiting.has(what)) continue;
    Object.assign(p, { busy: true, wait: nets.length, len: countOf(what) });
    p.timer = setTimeout(() => { p.busy = false; }, 40e3);
    paging.set(what, p);
    Nets.more(what, nets);
  }
}
let placeTimer, moreTimer, scrolledAt = 0;
$("#screen").addEventListener("scroll", () => {
  if (onFeed()) { clearTimeout(placeTimer); placeTimer = setTimeout(() => { if (onFeed()) { readPlace(); lookStart(); } }, 300); }
  scrolledAt = Date.now();
  if (signals.look) lookEnd();
  moreTimer ||= setTimeout(() => { moreTimer = 0; maybeMore(); }, 120);
}, { passive: true });

// Вернулись в приложение: если прошло больше десяти минут, лента обновится сама
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { if (onFeed()) refresh(); else if (current()?.arg === "browser") render(); return; }
  clearTimeout(placeTimer); // свернули сразу после листания: место ещё не прочитано
  if (onFeed() && state.placed[state.feed]) readPlace();
  lookEnd();
  sendSignals();
  flushPlaces();
});

// ---------- Жесты ----------
// Вбок по ленте: «Подписки» и «Для меня». Вправо на открытом экране: назад.
let swipe = null, swipedAt = 0;
const swipeSide = () => (onFeed() ? (state.feed === "subs" ? -1 : 1) : onReels() ? (reels.kind === "subs" ? -1 : 1) : current() ? 1 : 0);
function swipeDraw() {
  if (!motion()) return;
  const s = $("#screen"), thumb = $(".thumb");
  s.style.transform = `translateX(${swipe.shift}px)`;
  if (thumb && onFeed()) { thumb.style.transition = "none"; thumb.style.transform = `translateX(${Math.min(100, Math.max(0, (state.feed === "me" ? 100 : 0) - (swipe.shift / s.clientWidth) * 100))}%)`; }
}
function swipeEnd(go) {
  const { shift, side, on } = swipe, s = $("#screen"), thumb = $(".thumb");
  swipe = null;
  if (!on) return;
  swipedAt = Date.now();
  const clean = () => { s.style.transform = s.style.willChange = ""; if (thumb) thumb.style.transition = thumb.style.transform = ""; };
  const next = () => { clean(); if (onFeed()) actions.feed({ to: state.feed === "subs" ? "me" : "subs" }, 90); else if (onReels()) actions.reelsKind({ to: reels.kind === "subs" ? "me" : "subs" }, 90); else actions.back({}, 90); };
  if (!go) { clean(); anim(s, [{ transform: `translateX(${shift}px)` }, { transform: "none" }], 200); return; }
  const out = anim(s, [{ transform: `translateX(${shift}px)`, opacity: 1 }, { transform: `translateX(${side * s.clientWidth}px)`, opacity: 0 }], 110, true);
  if (out) out.onfinish = () => { next(); out.cancel(); }; else next();
}
$("#screen").addEventListener("pointerdown", (e) => {
  // Края экрана оставляем системному жесту «Назад»
  if (!e.isPrimary || e.pointerType !== "touch" || !swipeSide() || e.clientX < 24 || e.clientX > innerWidth - 24 || e.target.closest(".ptabs, input, select, textarea")) { swipe = null; return; }
  swipe = { x: e.clientX, y: e.clientY, side: swipeSide(), shift: 0, on: false, path: [] };
});
$("#screen").addEventListener("pointermove", (e) => {
  if (!swipe || !e.isPrimary) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (!swipe.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }
    if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    swipe.on = true;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* палец уже убрали */ }
    e.currentTarget.getAnimations().forEach((a) => a.cancel());
    e.currentTarget.style.willChange = "transform";
  }
  swipe.path = [...swipe.path.slice(-4), [e.timeStamp, e.clientX]];
  swipe.shift = Math.sign(dx) === swipe.side ? dx : dx * 0.15; // в другую сторону идти некуда
  swipeDraw();
});
$("#screen").addEventListener("pointerup", () => {
  if (!swipe) return;
  const { path, shift, side } = swipe, a = path[0], b = path.at(-1);
  const speed = path.length > 1 ? (b[1] - a[1]) / Math.max(1, b[0] - a[0]) : 0; // пикселей за миллисекунду
  swipeEnd(shift * side > 40 && speed * side > -0.1 && (shift * side > $("#screen").clientWidth * 0.3 || speed * side > 0.35));
});
$("#screen").addEventListener("pointercancel", () => { if (swipe) swipeEnd(false); });

noteJoined();
Native.setPrefs(JSON.stringify(prefs));
render();
if (prefs.welcomed) loadFeed(state.feed).then(() => refresh()); else showWelcome(0);
Native.ready();
setTimeout(offerLinks, 5000);
