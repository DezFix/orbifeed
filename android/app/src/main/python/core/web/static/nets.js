// Обращения к сетям. X и Threads читает оболочка в скрытом окне, сети с открытым доступом — само ядро.
// Ответы ядра приходят теми же событиями, что и от оболочки, поэтому экранам всё равно, откуда пост.
const isOpen = (n) => NETS[n].open;
const can = (n, what) => NETS[n].can.includes(what);
const userOf = (id) => id.slice(id.indexOf("@") + 1);
// «X, Threads и RSS»
const listed = (nets) => { const n = nets.map((x) => esc(NETS[x].name)); return n.length > 1 ? `${n.slice(0, -1).join(", ")} и ${n.at(-1)}` : n[0] || ""; };
// Имя с собакой нужно людям, а у сайтов его нет
const nick = (net, user) => (net === "r" ? user : `@${user}`);

let accounts = {};
const netLog = [];
function learn(got) {
  accounts = got;
  for (const n in got) if (got[n].server) Object.assign(NETS[n], { sites: [got[n].server], limit: got[n].limit, profile: `${got[n].server}/@{user}` });
}
learn(window.BOOT.accounts);
const openOn = () => Object.fromEntries(Object.keys(accounts).map((n) => [n, accounts[n].on]));

async function askNet(net, action, data = {}) {
  let r;
  try { r = await api(`net/${net}/${action}`, data); } catch { r = { ok: false, state: "failed", text: "" }; }
  // В журнале только сеть, действие и итог: без имён и адресов
  netLog.push(`${new Date().toLocaleTimeString("ru")} ${NETS[net].name}: ${action}, ${r.ok ? `новых ${r.count ?? "нет"}` : `${r.state} ${r.error || ""}`}`);
  if (netLog.length > 60) netLog.shift();
  if (r.accounts) {
    const was = openOn();
    learn(r.accounts);
    if (JSON.stringify(was) !== JSON.stringify(openOn())) events.logins(openOn());
  }
  if (r.state === "limited" && (state.until[net] || 0) < r.until) events.paused({ net, state: "limited", until: r.until });
  return r;
}

const Nets = {
  refresh(feed, nets) {
    const round = Date.now(), pages = nets.filter((n) => !isOpen(n)); // общий номер, чтобы сети в «Для меня» чередовались
    if (pages.length) Native.refresh(feed, pages.join(","), String(round));
    for (const net of nets.filter(isOpen)) askNet(net, "refresh", { feed, round }).then((r) => {
      if (r.ok) events.feed({ net, feed });
      events.status({ net, feed, state: r.ok ? "done" : r.state === "unsure" ? "failed" : r.state });
    });
  },
  more(what, nets) {
    const pages = nets.filter((n) => !isOpen(n));
    if (pages.length) Native.more(what, pages.join(","));
    for (const net of nets.filter(isOpen)) askNet(net, "more", { what }).then(async (r) => {
      if (r.count) { if (what.includes(":")) await events.thread({ post: what }); else await events.feed({ net, feed: what }); }
      events.moreDone({ what, net });
    });
  },
  visit(what, url) {
    const net = what.split(":")[0];
    if (!isOpen(net)) return Native.visit(what, url);
    askNet(net, "visit", { what }).then((r) => events.threadDone({ post: what, ok: r.ok }));
  },
  act(kind, id, on) {
    const net = id.split(":")[0];
    if (!isOpen(net)) return Native.act(kind, id, on);
    askNet(net, "act", { kind, id, on }).then((r) => events.acted({ kind, id, on, ok: r.ok, clicked: r.state === "unsure", paused: r.state === "limited" }));
  },
  replies: (post, comment, quiet) => Native.replies(post, comment, quiet), // только там, где у комментария нет своей страницы
  send(net, text, reply) {
    if (!isOpen(net)) return Native.send(net, text, reply);
    askNet(net, "send", { text, reply }).then((r) => events.acted({ kind: "send", id: net, on: true, ok: r.ok, clicked: r.state === "unsure", paused: r.state === "limited" }));
  },
  page: (net, url) => (isOpen(net) ? Native.open(url) : Native.page(net, url)),
};

// ---------- Вход ----------
const field = (name, label, more) => `<label class="field"><span>${label}</span><input name="${name}" autocomplete="off" autocapitalize="none" spellcheck="false" ${more}></label>`;
const LOGIN = {
  bluesky: { button: "Войти", html: `<p class="note">Нужен пароль приложения, а не пароль от аккаунта. Он создаётся в настройках Bluesky, и его можно отозвать в любой момент.</p>
    <button type="button" class="secondary wide" data-do="link" data-url="https://bsky.app/settings/app-passwords">Создать пароль приложения</button>` +
    field("user", "Имя в Bluesky", `placeholder="anna.bsky.social" required`) + field("password", "Пароль приложения", `type="password" placeholder="abcd-efgh-ijkl-mnop" required`) },
  mastodon: { button: "Продолжить", html: `<p class="note">Mastodon состоит из многих серверов. Напишите свой, и откроется его страница входа: пароль вы введёте там.</p>` +
    field("server", "Адрес сервера", `inputmode="url" placeholder="mastodon.social" required`) },
};
function openLogin(net) {
  const kind = NETS[net].login;
  if (kind === "rss") {
    if ($("#welcome").hidden) return actions.go({ to: "sources" });
    return openSheet(sheetHead("Добавить сайт") + `<form class="netform" data-net="r" data-action="add">${field("url", "Адрес сайта или ленты", `inputmode="url" placeholder="habr.com" required`)}
      <p class="wrong" role="alert"></p><button class="primary wide r">Добавить</button></form>`);
  }
  openSheet(sheetHead(`Вход в ${esc(NETS[net].name)}`) + `<form class="netform" data-net="${net}" data-action="login">${LOGIN[kind].html}<p class="wrong" role="alert"></p><button class="primary wide">${LOGIN[kind].button}</button></form>`);
}
async function submitNet(form) {
  const { net, action } = form.dataset, button = form.querySelector("button.primary"), title = button.textContent;
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = action === "add" ? "Ищем ленту" : "Подключаемся";
  form.querySelector(".wrong").textContent = "";
  const r = await askNet(net, action, Object.fromEntries(new FormData(form)));
  if (form.isConnected) {
    button.disabled = false;
    button.textContent = title;
    if (!r.ok) { form.querySelector(".wrong").textContent = r.text || (r.state === "limited" ? stopText(net) : `${NETS[net].name} не ответил. Попробуйте ещё раз.`); return; }
    if (!$("#sheet").hidden && $("#sheet").contains(form)) closeSheet();
  }
  if (!r.ok) return;
  if (r.open) return Native.auth(r.open);
  if (action === "add") { loadFeed("subs"); if (current()?.name === "sources") render(); }
  toast(action === "add" ? `Добавлено: ${r.title}` : `Вы вошли в ${NETS[net].name}`);
}
document.addEventListener("submit", (e) => { e.preventDefault(); if (e.target.matches(".netform:not(.meform)")) submitNet(e.target); });

const ABOUT = { bluesky: "Вход по паролю приложения", mastodon: "Вход на странице вашего сервера", rss: "Сайты и блоги, вход не нужен" };
function accountRow(n) {
  const on = state.on[n], a = accounts[n], sites = a?.sources?.length;
  const about = n === "r" ? (sites ? `Добавлено сайтов: ${sites}` : ABOUT.rss) : on ? (a?.user ? `Вход выполнен: ${esc(nick(n, a.user))}` : "Вход выполнен") : ABOUT[NETS[n].login] || "Вход на странице сети";
  return `<div class="setting"><div><strong>${esc(NETS[n].name)}</strong><small>${about}</small></div>
    <button class="${on ? "secondary" : "primary"}" data-do="${on && n !== "r" ? "logout" : "login"}" data-net="${n}">${n === "r" ? (on ? "Изменить" : "Добавить") : on ? "Выйти" : "Войти"}</button></div>`;
}
function sourcesScreen() {
  const list = accounts.r.sources;
  return { title: "Сайты RSS", html: `<div class="sets"><form class="netform" data-net="r" data-action="add">${field("url", "Адрес сайта или ленты", `inputmode="url" enterkeyhint="done" placeholder="habr.com" required`)}
      <p class="wrong" role="alert"></p><button class="primary wide">Добавить</button></form>
    ${list.length ? `<h2 class="sub">Добавленные</h2><div class="card">${list.map((s) => `<div class="setting"><div><strong>${esc(s.title)}</strong><small>${s.bad ? "Не ответил в прошлый раз" : esc(s.user)}</small></div>
      <button class="secondary" data-do="dropSource" data-user="${esc(s.user)}" aria-label="Убрать ${esc(s.title)}">Убрать</button></div>`).join("")}</div>` : ""}
    <p class="note">Записи сайтов появятся в «Подписках». Приложение берёт их прямо с этих сайтов.</p></div>` };
}
const netActions = {
  dropSource: async (d) => { const r = await askNet("r", "remove", { user: d.user }); if (r.ok) { await loadFeed("subs"); render(); toast("Сайт убран, его записи удалены"); } },
  unveil: (d) => { unveiled.add(d.id); document.querySelectorAll(`[data-veil="${CSS.escape(d.id)}"]`).forEach((el) => { el.querySelector(".veil").remove(); el.classList.remove("closed"); }); },
};
