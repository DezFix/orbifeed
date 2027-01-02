// Люди, поиск, уведомления, ответы. Всё открывается в приложении: оболочка читает страницу сети в скрытом окне.
const personId = (p) => `${p.net}:@${p.user}`;
const visiting = new Set(); // что сейчас загружается: «x:@имя», «x:!», «x:?p:слово»
// У сети со скрытым окном оно одно, поэтому новое открытие отменяет прежнее
const visit = (what, url = "") => {
  if (!isOpen(what.split(":")[0])) for (const old of visiting) if (old.split(":")[0] === what.split(":")[0]) visiting.delete(old);
  visiting.add(what);
  Nets.visit(what, url);
};

// Открытое только что второй раз не загружаем: лишние обращения к сети вредят аккаунту
const visited = new Map();
const visitOnce = (what, url) => { if (Date.now() - (visited.get(what) || 0) > 3 * 60e3) visit(what, url); };

// Ссылка на пост или человека из подключённых сетей -> их id в приложении
function inApp(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^mobile\./, "");
  const at = (s) => new URL(s).hostname.replace(/^www\./, "") === host;
  const net = NET_IDS.find((n) => NETS[n].sites.slice(0, 1).some(at)) || NET_IDS.find((n) => NETS[n].sites.some(at)); // instagram.com есть и у Threads: он через него впускает
  if (!net) return null;
  const post = u.pathname.match(new RegExp(NETS[net].post_link));
  if (post) return { net, post: `${net}:${NETS[net].short_codes ? codeToId(post[1]) : post.slice(1).join("/")}` };
  const person = u.pathname.match(new RegExp(NETS[net].person_link));
  return person ? { net, person: `${net}:@${person[1]}` } : null;
}
function codeToId(code) {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return String([...code.slice(0, 11)].reduce((sum, ch) => sum * 64n + BigInt(abc.indexOf(ch)), 0n));
}

// ---------- Страница человека ----------
// what: «x:@имя» или вкладка «x:@имя/media»
const baseOf = (what) => what.split("/")[0];
const personTab = (what) => what.split("/")[1] || "";
async function loadPerson(what, failed = false) {
  const got = await api(`person/${encodeURIComponent(what)}`);
  await moving;
  remember(got.posts);
  if (current()?.name !== "person" || current().arg !== what) return;
  state.person = { id: what, ...got, failed };
  render();
}
function personScreen(what) {
  const id = baseOf(what), tab = personTab(what), net = id.split(":")[0], user = userOf(id), name = esc(NETS[net].name);
  const known = state.person && baseOf(state.person.id) === id ? state.person : { person: null, posts: [] };
  const seen = [...state.posts.values()].find((p) => personId(p).toLowerCase() === id.toLowerCase());
  const p = known.person || { net, user, name: seen?.name || user, avatar: seen?.avatar || "", about: "", followers: null };
  const busy = visiting.has(what), page = paging.get(what), posts = known.id === what ? known.posts : [];
  const picture = (key, url, label, inner) => {
    if (!url) return inner;
    MEDIA.set(key, { media: [{ type: "photo", url, alt: "" }], name: `${net}_${p.user}` });
    return `<button data-do="media" data-key="${esc(key)}" data-i="0" aria-label="${label}">${inner}</button>`;
  };
  const host = p.site && p.site.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  const facts = [p.place && `<span>${icon("pin")}${esc(p.place)}</span>`,
    host && `<button data-do="link" data-url="${esc(p.site)}">${icon("chain")}<span>${esc(host.slice(0, 40))}</span></button>`,
    p.joined && `<span>${icon("date")}В ${name} с ${esc(new Date(p.joined * 1000).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" }))}</span>`,
    p.closed && `<span>${icon("shield")}Закрытый аккаунт</span>`].filter(Boolean);
  const counts = [["Посты", p.posts], ["Подписки", p.follows], ["Читатели", p.followers]].filter(([, n]) => n != null);
  const tabs = NETS[net].tabs.filter((t) => !t.flag || p[t.flag] || t.id === tab);
  const list = tab === "media" ? `<div class="gallery">${posts.map(tilesHtml).join("")}</div>` : posts.map((x) => postHtml(x, x.pin ? "Закреплённый пост" : "")).join("");
  return { title: esc(p.name), html: `<div class="person ${net}"><div class="cover">${picture(`${id}!b`, p.banner, "Открыть обложку", p.banner ? `<img src="${esc(p.banner)}" alt="">` : "")}</div>
      <div class="phead">${picture(`${id}!a`, p.avatar, "Открыть фото профиля", avatarHtml(p))}<div class="pbuttons">
        <button class="iconbtn" data-do="personMenu" data-id="${esc(id)}" aria-label="Ещё">${icon("more")}</button>
        ${can(net, "follow") && !isMe(id) ? `<button class="${p.following ? "secondary" : "primary"}" data-do="follow" data-id="${esc(id)}" ${known.person ? "" : "disabled"}>${p.following ? "Вы подписаны" : "Подписаться"}</button>` : ""}</div></div>
      <h2>${esc(p.name)}${p.verified ? `<span class="tick" role="img" aria-label="Подтверждённый аккаунт">${icon("check")}</span>` : ""}</h2>
      <small>${esc(nick(net, p.user))} в ${name}${p.follows_you ? `<span class="you">Читает вас</span>` : ""}</small>
      ${p.about ? textBlock(id, net, p.about, "") : ""}${facts.length ? `<div class="pfacts">${facts.join("")}</div>` : ""}
      ${counts.length ? `<dl class="counts">${counts.map(([t, n]) => `<div><dd>${short(n)}</dd><dt>${t}</dt></div>`).join("")}</dl>` : ""}</div>
    <div class="ptabs ${net}" role="group" aria-label="Что показать" ${tabs.length < 2 ? "hidden" : ""}>${tabs.map((t) => `<button data-do="personTab" data-id="${esc(t.id ? `${id}/${t.id}` : id)}" aria-pressed="${t.id === tab}">${esc(t.name)}</button>`).join("")}</div>
    ${list}<p class="empty">${busy ? "Загружаем" : known.failed && !posts.length ? `${name} не показал эту страницу. <button class="inline" data-do="retry">Повторить</button>` : page?.busy ? "Загружаем ещё" : !posts.length ? "Здесь пока пусто." : page?.end ? `Больше ${name} ничего не показал. <button class="inline" data-do="moreAgain">Проверить ещё раз</button>` : ""}</p>` };
}
// Вкладка «Медиа»: сетка снимков, нажатие открывает просмотр
function tilesHtml(p) {
  MEDIA.set(p.id, { media: p.media, name: `${p.net}_${p.user}` });
  return p.media.map((m, i) => `<button ${p.veil && !unveiled.has(p.id) ? `class="blur"` : ""} data-do="media" data-key="${esc(p.id)}" data-i="${i}" aria-label="${m.type === "photo" ? "Открыть фото" : "Смотреть видео"}: ${esc(m.alt || p.text.slice(0, 60) || "без описания")}">
    <img src="${esc(m.type === "photo" ? sized(m.url, "small") : m.poster)}" alt="" loading="lazy">${m.type === "photo" ? "" : `<span class="tag">${m.type === "gif" ? "GIF" : m.sec ? clock(m.sec) : "Видео"}</span>`}</button>`).join("");
}

// ---------- Поиск ----------
const search = { kind: "u", text: "", people: [], posts: [] };
const searching = () => active().filter((n) => can(n, "search"));
const searchKeys = () => searching().map((n) => `${n}:?${search.kind}:${search.text}`);
function searchScreen() {
  return { title: "Поиск", html: `<form class="find" id="find"><input id="q" type="search" enterkeyhint="search" placeholder="Имя или слова из поста" aria-label="Что искать" value="${esc(search.text)}" autocomplete="off">
      <div class="choice" role="group" aria-label="Что искать">${[["u", "Людей"], ["p", "Посты"]].map(([k, t]) => `<button type="button" data-do="findKind" data-kind="${k}" aria-pressed="${search.kind === k}">${t}</button>`).join("")}</div></form><div id="found">${foundHtml()}</div>` };
}
function foundHtml() {
  if (!search.text) return emptyHtml(`Ищем сразу в ${listed(searching()) || "подключённых сетях"}.`);
  const busy = searchKeys().some((k) => visiting.has(k));
  const exact = search.kind === "u" ? searching().filter((n) => new RegExp(`^(?:${NETS[n].names})$`).test(`@${search.text.replace(/^@/, "")}`)).map((n) =>
    rowHtml(`data-do="person" data-id="${n}:@${esc(search.text.replace(/^@/, ""))}"`, `@${esc(search.text.replace(/^@/, ""))}`, `Открыть профиль в ${esc(NETS[n].name)}`)).join("") : "";
  const list = search.kind === "u" ? search.people.map((p) => `<button class="row who ${p.net}" data-do="person" data-id="${esc(personId(p))}">${avatarHtml(p)}<span><strong>${esc(p.name)}</strong>
      <small>@${esc(p.user)} в ${esc(NETS[p.net].name)}${p.followers != null ? `, ${short(p.followers)} читают` : ""}</small>${p.about ? `<small class="cut">${esc(p.about)}</small>` : ""}</span></button>`).join("")
    : search.posts.map((p) => postHtml(p)).join("");
  return list + `<p class="empty">${busy ? "Ищем" : list ? "" : "Ничего не нашлось."}</p>` + exact;
}
async function loadFound() {
  const text = search.text, kind = search.kind, got = await Promise.all(searchKeys().map((k) => api(`found?q=${encodeURIComponent(k)}`)));
  if (text !== search.text || kind !== search.kind) return;
  // Сети чередуем: порядок внутри каждой задаёт она сама
  const mix = (lists) => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i]).filter(Boolean)).flat();
  search.people = mix(got.map((g) => g.people));
  search.posts = remember(mix(got.map((g) => g.posts)));
  if (current()?.name === "search") { $("#found").innerHTML = foundHtml(); watchVideos(); }
}
function runSearch(text = $("#q").value.trim()) {
  if (!text) return;
  if (!searching().length) return toast("Сначала войдите в аккаунт");
  Object.assign(search, { text, people: [], posts: [] });
  searchKeys().forEach((k) => { paging.delete(k); visit(k); });
  loadFound();
}
document.addEventListener("submit", (e) => { e.preventDefault(); if (e.target.id === "find") { $("#q").blur(); runSearch(); } });

// ---------- Уведомления ----------
const NOTICE = { like: ["like", "Нравится ваш пост"], repost: ["repost", "Репост вашего поста"], follow: ["person", "Новый читатель"], reply: ["reply", ""], other: ["bell", ""] };
function noticesScreen() {
  const list = state.notices.filter((n) => state.on[n.net]);
  const busy = NET_IDS.some((n) => visiting.has(`${n}:!`));
  const nets = NET_IDS.filter((n) => can(n, "notices") && (state.on[n] || lost(n)));
  const rest = !nets.length ? rowHtml('data-do="go" data-to="accounts"', "Подключить соцсеть", "Уведомления появятся после входа") : nets.map((n) => (!state.on[n] ? rowHtml(`data-do="login" data-net="${n}"`, `Войти в ${esc(NETS[n].name)}`, "Нужен вход в аккаунт")
    : NETS[n].own_notices && (isOpen(n) || visiting.has(`${n}:!`) || list.some((x) => x.net === n)) ? "" : rowHtml(`data-do="page" data-net="${n}" data-page="notices"`, `Уведомления ${esc(NETS[n].name)}`, "Открыть на странице сети"))).join("");
  return { title: "Уведомления", html: rest + list.map((n) => {
    if (n.kind === "reply" && n.post?.text) return postHtml(state.posts.get(n.post.id) || n.post);
    const [ic, words] = NOTICE[n.kind] || NOTICE.other;
    const to = n.post ? `data-do="open" data-id="${esc(n.post.id)}"` : n.people[0] ? `data-do="person" data-id="${esc(n.people[0].id)}"` : "disabled";
    return `<button class="notice ${n.net}" ${to}><span class="nicon">${icon(ic)}</span><span><span class="faces">${n.people.slice(0, 5).map((p) => avatarHtml(p)).join("")}</span>
      <strong>${esc(n.text || words)}</strong><small>${ago(n.ts)}</small>${n.post?.text || n.detail ? `<small class="cut">${textLabel(`${n.id}!n`, n.net, n.post?.text || n.detail, n.post?.lang)}</small>` : ""}</span></button>`;
  }).join("") + `<p class="empty">${busy ? "Загружаем уведомления" : list.length ? "" : "Новых уведомлений нет."}</p>` };
}
async function loadNotices() {
  state.notices = await api("notices");
  remember(state.notices.map((n) => n.post).filter((p) => p && !state.posts.has(p.id)));
  if (state.tab === "notices" && !current()) render();
}

// ---------- Новый пост и ответ ----------
const drafts = new Map(); // "" — новый пост, иначе id поста, на который отвечаем
const sending = new Map(); // сеть -> { key, text }
let writing = null;
const posted = new Map(); // сеть -> текст, который там уже опубликован
function openWriter(replyTo = "") {
  const p = replyTo ? state.posts.get(replyTo) : null, nets = p ? [p.net] : writers();
  if (!nets.length) { toast("Сначала подключите соцсеть"); return go("accounts"); }
  const pages = nets.filter((n) => !isOpen(n));
  writing = replyTo;
  openSheet(sheetHead(p ? "Ответ" : "Новый пост") + (p ? `<p class="meta">${esc(p.name)}: ${esc(p.text.slice(0, 140))}</p>` : "") +
    `<textarea id="draft" rows="5" placeholder="${p ? "Ваш ответ" : "Что нового?"}" aria-label="Текст">${esc(drafts.get(replyTo) || "")}</textarea>` + nets.map((n) => p ? `<small class="${n}" id="count-${n}"></small>` :
    `<label class="send ${n}"><span><strong>${esc(NETS[n].name)}</strong><small id="count-${n}"></small></span><input type="checkbox" role="switch" id="to-${n}" data-target="${n}"></label>`).join("") +
    `<button class="primary wide ${p ? p.net : ""}" id="send" data-do="publish"></button>
    <p class="note">${pages.length ? `Фото пока можно добавить только на странице сети: ${pages.map((n) => `<button class="inline" data-do="site" data-net="${n}">открыть ${esc(NETS[n].name)}</button>`).join(", ")}.` : "Фото к постам приложение пока не добавляет."}</p>`);
  checkDraft();
}
// Куда можно писать: подключённые сети, где это возможно
const writers = () => NET_IDS.filter((n) => can(n, "send") && state.on[n]);
const isPosted = (n, text) => !writing && posted.get(n) === text;
// Куда уйдёт текст: в ответе это сеть самого поста, в новом посте выбранные сети, где его ещё нет
const targets = (text) => (writing ? [writing.split(":")[0]] : writers().filter((n) => prefs.postTo.includes(n) && !isPosted(n, text))).filter((n) => state.on[n]);
function pickTarget(net, on) {
  setPref("postTo", NET_IDS.filter((n) => (n === net ? on : prefs.postTo.includes(n))));
  checkDraft();
}
function checkDraft() {
  if (!$("#draft")) return;
  const value = $("#draft").value, text = value.trim(), len = [...value].length, to = targets(text);
  drafts.set(writing, value);
  for (const n of writing ? to : writers()) {
    if (!$(`#count-${n}`)) continue; // вход появился, пока окно открыто
    const over = len - NETS[n].limit;
    $(`#count-${n}`).textContent = !state.on[n] ? "Нужен вход" : sending.has(n) ? "Отправляем" : text && isPosted(n, text) ? "Уже опубликовано" : over > 0 ? `Лишних символов: ${over}` : `${len} из ${NETS[n].limit}`;
    const box = $(`#to-${n}`);
    if (box) { box.disabled = !state.on[n] || sending.has(n) || !!text && isPosted(n, text); box.checked = state.on[n] && prefs.postTo.includes(n); }
  }
  const busy = to.some((n) => sending.has(n)), names = to.map((n) => NETS[n].name).join(", ");
  $("#send").textContent = busy ? "Отправляем" : writing ? `Ответить в ${NETS[writing.split(":")[0]].name}` : names ? `Опубликовать в ${names}` : "Опубликовать";
  $("#send").disabled = !text || !to.length || busy || to.some((n) => len > NETS[n].limit);
}
function sent({ id: net, ok, clicked, paused }) {
  const job = sending.get(net), name = NETS[net].name;
  sending.delete(net);
  if (!job) return;
  if (ok) {
    toast(job.key ? `Ответ отправлен в ${name}` : `Опубликовано в ${name}`);
    if (job.key) signal("reply", job.key); else posted.set(net, job.text);
    // Черновик больше не нужен, когда текст ушёл во все выбранные сети. Если где-то не вышло, он остаётся
    const waiting = !job.key && job.nets.some((n) => posted.get(n) !== job.text);
    if (!waiting && (drafts.get(job.key) || "").trim() === job.text) {
      drafts.delete(job.key);
      if (!job.key) posted.clear();
      if ($("#draft") && writing === job.key) return closeSheet(), again(job);
    }
    again(job);
  } else toast(paused && stopped(net) ? `${stopText(net)}. Текст сохранён` : clicked ? `${name} не подтвердил отправку. Проверьте свой профиль, прежде чем повторять.` : `Не получилось отправить в ${name}. Текст сохранён, попробуйте ещё раз.`);
  checkDraft();
}
// Ответ отправлен: перечитываем комментарии
const again = (job) => { if (job.key && current()?.arg === job.key) visit(job.key); };

const peopleActions = {
  tag: (d) => { search.kind = "p"; go("search"); runSearch(d.text); $("#q").value = d.text; },
  person: (d) => {
    const net = d.id.split(":")[0], home = accounts[net]?.server?.replace("https://", "");
    if (home && d.id.toLowerCase().endsWith(`@${home}`)) d = { id: d.id.slice(0, -home.length - 1) }; // свой сервер в имени не пишут
    if (current()?.name === "person" && baseOf(current().arg).toLowerCase() === d.id.toLowerCase()) return $("#sheet").hidden || closeSheet();
    if (!$("#sheet").hidden) closeSheet();
    state.person = null;
    signal("person", d.id);
    paging.delete(d.id);
    visitOnce(d.id);
    go("person", d.id);
    loadPerson(d.id);
  },
  personTab: (d) => {
    if (current().arg === d.id) return;
    const s = $("#screen"), edge = $(".person").offsetHeight;
    state.scroll[`person:${d.id}`] = Math.min(s.scrollTop, edge); // шапка остаётся там же, список начинается сверху
    current().arg = d.id;
    paging.delete(d.id);
    visitOnce(d.id);
    render();
    refocus(`.ptabs [data-id="${CSS.escape(d.id)}"]`);
    loadPerson(d.id);
  },
  personMenu: (d) => {
    const net = d.id.split(":")[0], user = userOf(d.id), url = net === "r" ? state.person?.person?.url || accounts.r.sources.find((s) => s.user === user)?.url || "" : NETS[net].profile.replace("{user}", user.split("@").map(encodeURIComponent).join("@"));
    const line = (attrs, ic, text) => `<button class="line" ${attrs}>${icon(ic)}<span>${text}</span></button>`;
    openSheet(sheetHead(esc(nick(net, user))) + line(`data-do="share" data-url="${esc(url)}"`, "out", "Поделиться ссылкой") + line(`data-do="copyLink" data-url="${esc(url)}"`, "copy", "Скопировать ссылку") +
      line(`data-do="mute" data-id="${esc(d.id)}"`, "close", prefs.mutedUsers.includes(d.id.toLowerCase()) ? "Вернуть в ленту" : "Скрыть из ленты") +
      line(`data-do="personSite" data-net="${net}" data-url="${esc(url)}"`, "next", `Открыть на сайте ${esc(NETS[net].name)}`));
  },
  personSite: (d) => { closeSheet(); Nets.page(d.net, d.url); },
  moreAgain: () => { paging.delete(current().arg); maybeMore(true); render(); },
  retry: () => { const id = current().arg; visit(id); render(); },
  follow: (d) => {
    const p = state.person.person, on = !p.following;
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    const run = () => { setFollow(d.id, on); Nets.act("follow", d.id, on); };
    if (on) return run();
    openSheet(sheetHead("Отписаться?") + `<p>Посты ${esc(p.name)} пропадут из «Подписок».</p><button class="primary wide" data-do="unfollow" data-id="${esc(d.id)}">Отписаться</button>`);
  },
  unfollow: (d) => { closeSheet(); setFollow(d.id, false); Nets.act("follow", d.id, false); },
  mute: (d) => {
    const id = d.id.toLowerCase(), on = !prefs.mutedUsers.includes(id);
    setPref("mutedUsers", on ? [...prefs.mutedUsers, id] : prefs.mutedUsers.filter((x) => x !== id));
    if (!$("#sheet").hidden) closeSheet();
    render();
    toast(on ? "Посты этого автора скрыты из ленты" : "Автор снова в ленте");
  },
  search: () => { go("search"); $("#q").focus(); },
  findKind: (d) => { const text = $("#q").value.trim(); search.kind = d.kind; search.text = ""; render(); $("#q").value = text; if (text) runSearch(text); },
  compose: () => openWriter(),
  answer: (d) => openWriter(d.id),
  publish: () => {
    const text = $("#draft").value.trim(), nets = targets(text), key = writing;
    drafts.set(key, $("#draft").value);
    nets.forEach((n) => sending.set(n, { key, text, nets }));
    checkDraft();
    nets.forEach((n) => Nets.send(n, text, key));
  },
  site: (d) => { const text = $("#draft").value.trim(); if (writing) Native.reply(writing); else Native.publish(d.net, text); },
};
function setFollow(id, on) {
  api("followed", { id, on });
  const p = state.person && baseOf(state.person.id) === id && state.person.person;
  if (p && p.following !== on) { p.following = on; p.followers = Math.max(0, p.followers + (on ? 1 : -1)); render(); }
}
