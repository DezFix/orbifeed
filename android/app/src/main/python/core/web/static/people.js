// Люди, поиск, уведомления, ответы. Всё открывается в приложении: оболочка читает страницу сети в скрытом окне.
const personId = (p) => `${p.net}:@${p.user}`;
const visiting = new Set(); // что сейчас загружается: «x:@имя», «x:!», «x:?p:слово»
// У каждой сети одно скрытое окно, поэтому новое открытие отменяет прежнее
const visit = (what, url = "") => {
  for (const old of visiting) if (old.split(":")[0] === what.split(":")[0]) visiting.delete(old);
  visiting.add(what);
  Native.visit(what, url);
};

// Ссылка на пост или человека из подключённых сетей -> их id в приложении
function inApp(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^mobile\./, "");
  const net = NET_IDS.find((n) => NETS[n].sites.some((s) => new URL(s).hostname.replace(/^www\./, "") === host));
  if (!net || host === "instagram.com") return null;
  const post = u.pathname.match(new RegExp(NETS[net].post_link));
  if (post) return { net, post: `${net}:${NETS[net].short_codes ? codeToId(post[1]) : post[1]}` };
  const person = u.pathname.match(new RegExp(NETS[net].person_link));
  return person ? { net, person: `${net}:@${person[1]}` } : null;
}
function codeToId(code) {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return String([...code.slice(0, 11)].reduce((sum, ch) => sum * 64n + BigInt(abc.indexOf(ch)), 0n));
}

// ---------- Страница человека ----------
async function loadPerson(id, failed = false) {
  const got = await api(`person/${encodeURIComponent(id)}`);
  remember(got.posts);
  if (current()?.name !== "person" || current().arg !== id) return;
  state.person = { id, ...got, failed };
  render();
}
function personScreen(id) {
  const known = state.person?.id === id ? state.person : { person: null, posts: [] };
  const net = id.split(":")[0], user = id.split("@")[1], name = NETS[net].name;
  const seen = [...state.posts.values()].find((p) => personId(p).toLowerCase() === id.toLowerCase());
  const p = known.person || { net, user, name: seen?.name || user, avatar: seen?.avatar || "", about: "", followers: null };
  const busy = visiting.has(id), page = paging.get(id), hidden = prefs.mutedUsers.includes(id.toLowerCase());
  const facts = [p.followers != null && `${short(p.followers)} читают`, p.follows != null && `${short(p.follows)} в подписках`, p.follows_you && "Читает вас"].filter(Boolean);
  return { title: "Профиль", html: `${p.banner ? `<img class="banner" src="${esc(p.banner)}" alt="">` : ""}<div class="person ${net}"><div class="phead">${avatarHtml(p)}<div><h2>${esc(p.name)}</h2><small>@${esc(p.user)} в ${esc(name)}</small></div></div>
      ${p.about ? textBlock(id, net, p.about, "") : ""}${facts.length ? `<p class="meta">${facts.join(", ")}</p>` : ""}${p.closed ? `<p class="meta">Закрытый аккаунт</p>` : ""}
      <div class="pbuttons"><button class="${p.following ? "secondary" : "primary"}" data-do="follow" data-id="${esc(id)}" ${known.person ? "" : "disabled"}>${p.following ? "Вы подписаны" : "Подписаться"}</button>
        <button class="secondary" data-do="mute" data-id="${esc(id)}">${hidden ? "Вернуть в ленту" : "Скрыть из ленты"}</button></div></div>
    ${known.posts.map((x) => postHtml(x)).join("")}<p class="empty">${busy ? "Загружаем посты" : known.failed && !known.posts.length ? `${esc(name)} не показал эту страницу. <button class="inline" data-do="retry">Повторить</button>` : page?.busy ? "Загружаем ещё" : !known.posts.length ? "Постов пока нет." : page?.end ? `Больше постов ${esc(name)} не показал. <button class="inline" data-do="moreAgain">Проверить ещё раз</button>` : ""}</p>` };
}

// ---------- Поиск ----------
const search = { kind: "u", text: "", people: [], posts: [] };
const searchKeys = () => active().map((n) => `${n}:?${search.kind}:${search.text}`);
function searchScreen() {
  return { title: "Поиск", html: `<form class="find" id="find"><input id="q" type="search" enterkeyhint="search" placeholder="Имя или слова из поста" aria-label="Что искать" value="${esc(search.text)}" autocomplete="off">
      <div class="choice" role="group" aria-label="Что искать">${[["u", "Людей"], ["p", "Посты"]].map(([k, t]) => `<button type="button" data-do="findKind" data-kind="${k}" aria-pressed="${search.kind === k}">${t}</button>`).join("")}</div></form><div id="found">${foundHtml()}</div>` };
}
function foundHtml() {
  if (!search.text) return emptyHtml(`Ищем сразу в ${active().map((n) => esc(NETS[n].name)).join(" и ") || "подключённых сетях"}.`);
  const busy = searchKeys().some((k) => visiting.has(k));
  const exact = search.kind === "u" && /^@?[\w.]{2,30}$/.test(search.text) ? active().filter((n) => !NETS[n].short_codes ? /^@?\w{1,15}$/.test(search.text) : true).map((n) =>
    rowHtml(`data-do="person" data-id="${n}:@${esc(search.text.replace("@", ""))}"`, `@${esc(search.text.replace("@", ""))}`, `Открыть профиль в ${esc(NETS[n].name)}`)).join("") : "";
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
  if (!active().length) return toast("Сначала войдите в аккаунт");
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
  const rest = NET_IDS.map((n) => (!state.on[n] ? rowHtml(`data-do="login" data-net="${n}"`, `Войти в ${esc(NETS[n].name)}`, "Нужен вход в аккаунт")
    : NETS[n].own_notices && (visiting.has(`${n}:!`) || list.some((x) => x.net === n)) ? "" : rowHtml(`data-do="page" data-net="${n}" data-page="notices"`, `Уведомления ${esc(NETS[n].name)}`, "Открыть на странице сети"))).join("");
  return { title: "Уведомления", html: rest + list.map((n) => {
    if (n.kind === "reply" && n.post?.text) return postHtml(state.posts.get(n.post.id) || n.post);
    const [ic, words] = NOTICE[n.kind] || NOTICE.other;
    const to = n.post ? `data-do="open" data-id="${esc(n.post.id)}"` : n.people[0] ? `data-do="person" data-id="${esc(n.people[0].id)}"` : "disabled";
    return `<button class="notice ${n.net}" ${to}><span class="nicon">${icon(ic)}</span><span><span class="faces">${n.people.slice(0, 5).map((p) => avatarHtml(p)).join("")}</span>
      <strong>${esc(n.text || words)}</strong><small>${ago(n.ts)}</small>${n.post?.text || n.detail ? `<small class="cut">${esc(n.post?.text || n.detail)}</small>` : ""}</span></button>`;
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
function openWriter(replyTo = "") {
  const p = replyTo ? state.posts.get(replyTo) : null, nets = p ? [p.net] : NET_IDS;
  writing = replyTo;
  openSheet(sheetHead(p ? "Ответ" : "Новый пост") + (p ? `<p class="meta">${esc(p.name)}: ${esc(p.text.slice(0, 140))}</p>` : "") +
    `<textarea id="draft" rows="5" placeholder="${p ? "Ваш ответ" : "Что нового?"}" aria-label="Текст">${esc(drafts.get(replyTo) || "")}</textarea>` + nets.map((n) =>
    `<div class="send ${n}"><small id="count-${n}"></small><button class="primary" id="send-${n}" data-do="publish" data-net="${n}"></button></div>`).join("") +
    `<p class="note">Фото пока можно добавить только на странице сети: ${nets.map((n) => `<button class="inline" data-do="site" data-net="${n}">открыть ${esc(NETS[n].name)}</button>`).join(", ")}.</p>`);
  checkDraft();
}
function checkDraft() {
  if (!$("#draft")) return;
  const text = $("#draft").value, len = [...text].length;
  drafts.set(writing, text);
  NET_IDS.forEach((n) => {
    const button = $(`#send-${n}`);
    if (!button) return;
    const over = len > NETS[n].limit, busy = sending.has(n);
    $(`#count-${n}`).textContent = !state.on[n] ? "Нужен вход" : over ? `Лишних символов: ${len - NETS[n].limit}` : `${len} из ${NETS[n].limit}`;
    button.textContent = busy ? "Отправляем" : `${writing ? "Ответить" : "Опубликовать"} в ${NETS[n].name}`;
    button.disabled = !state.on[n] || !text.trim() || over || busy;
  });
}
function sent({ id: net, ok, clicked }) {
  const job = sending.get(net), name = NETS[net].name;
  sending.delete(net);
  if (!job) return;
  if (ok) {
    toast(job.key ? `Ответ отправлен в ${name}` : `Опубликовано в ${name}`);
    if (drafts.get(job.key) === job.text && ![...sending.values()].some((s) => s.key === job.key)) {
      // При публикации в обе сети текст остаётся в окне, пока его не закроют
      if (job.key) { drafts.delete(job.key); if ($("#draft") && writing === job.key) closeSheet(); }
    }
    if (job.key && current()?.arg === job.key) { visit(job.key); }
  } else toast(clicked ? `${name} не подтвердил отправку. Проверьте свой профиль, прежде чем повторять.` : `Не получилось отправить в ${name}. Текст сохранён, попробуйте ещё раз.`);
  if (ok && !job.key) { job.done = true; const b = $(`#send-${net}`); if (b) { checkDraft(); b.textContent = `Опубликовано в ${name}`; b.disabled = true; return; } }
  checkDraft();
}

const peopleActions = {
  tag: (d) => { search.kind = "p"; go("search"); runSearch(d.text); $("#q").value = d.text; },
  person: (d) => {
    if (current()?.name === "person" && current().arg === d.id) return;
    if (!$("#sheet").hidden) closeSheet();
    state.person = null;
    paging.delete(d.id);
    visit(d.id);
    go("person", d.id);
    loadPerson(d.id);
  },
  moreAgain: () => { paging.delete(current().arg); maybeMore(true); render(); },
  retry: () => { const id = current().arg; visit(id); render(); },
  follow: (d) => {
    const p = state.person.person, on = !p.following;
    if (!state.on[p.net]) return toast(`Сначала войдите в ${NETS[p.net].name}`);
    const run = () => { setFollow(d.id, on); Native.act("follow", d.id, on); };
    if (on) return run();
    openSheet(sheetHead("Отписаться?") + `<p>Посты ${esc(p.name)} пропадут из «Подписок».</p><button class="primary wide" data-do="unfollow" data-id="${esc(d.id)}">Отписаться</button>`);
  },
  unfollow: (d) => { closeSheet(); setFollow(d.id, false); Native.act("follow", d.id, false); },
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
  publish: (d) => {
    const text = $("#draft").value.trim();
    drafts.set(writing, text);
    sending.set(d.net, { key: writing, text });
    checkDraft();
    Native.send(d.net, text, writing);
  },
  site: (d) => { const text = $("#draft").value.trim(); if (writing) Native.reply(writing); else Native.publish(d.net, text); },
};
function setFollow(id, on) {
  api("followed", { id, on });
  const p = state.person?.id === id && state.person.person;
  if (p && p.following !== on) { p.following = on; p.followers = Math.max(0, p.followers + (on ? 1 : -1)); render(); }
}
