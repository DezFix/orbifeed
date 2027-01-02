// Раздел «Мой профиль»: мои страницы, мои подписки и новый пост.
const mine = { net: "", got: {} }; // net — чьи подписки показаны, пусто — все
// Имя в X и Threads оболочка находит на странице сети, у остальных оно известно со входа
const myName = (n) => (isOpen(n) ? accounts[n]?.user : prefs.me[n]) || "";
// 0.1.26 принимала за имя заглушку X: забываем её
if (prefs.me.x === "unknown") setPref("me", { ...prefs.me, x: "" });
const asked = new Map(); // когда последний раз открывали мою страницу, даже если она не загрузилась
const isMe = (id) => myName(id.split(":")[0]).toLowerCase() === userOf(id).toLowerCase();
const myList = (n) => `${n}:@${myName(n)}/following`;
const isMyList = (what) => what.endsWith("/following");
const myNets = () => NET_IDS.filter((n) => state.on[n]);
const showing = () => (myNets().includes(mine.net) ? [mine.net] : myNets());

function setMe(net, user) {
  if (myName(net).toLowerCase() === user.toLowerCase()) return;
  setPref("me", { ...prefs.me, [net]: user });
  delete mine.got[net];
  if (state.tab === "mine" && !current()) loadMine(); // раздел открыт и ждал имени
}
// Не чаще раза в полчаса, даже если не получилось
function once(what) {
  if (Date.now() - (asked.get(what) || 0) < 30 * 60e3) return false;
  asked.set(what, Date.now());
  return true;
}
// Страница сети сказала, кто вошёл. Это вернее имени, которое вписал человек
function gotMe({ net, user }) {
  visiting.delete(`${net}:@`);
  if (myName(net).toLowerCase() !== user.toLowerCase()) return setMe(net, user);
  if (state.tab === "mine" && !current() && !mine.got[net]?.person) drawMine([net]);
}
// X ответил, чей это аккаунт. Пустое имя — не сказал
function foundMe({ net, user }) {
  visiting.delete(`${net}:@`);
  if (user && myName(net).toLowerCase() !== user.toLowerCase()) return setMe(net, user);
  if (myName(net)) visitMine(net); else if (state.tab === "mine" && !current()) render();
}
async function readMine(n) {
  mine.got[n] = n === "r" ? { people: accounts.r.sources.map((s) => ({ net: "r", user: s.user, name: s.title, avatar: s.icon })) } : await api(`follows/${n}?user=${encodeURIComponent(myName(n))}`);
}
async function drawMine(nets = myNets()) {
  await Promise.all(nets.map(readMine));
  await moving;
  if (state.tab === "mine" && !current()) render();
}
async function loadMine() {
  await drawMine();
  for (const n of myNets()) {
    if (NETS[n].finds_me && !mine.got[n]?.person && once(`${n}:@`)) { visiting.add(`${n}:@`); Native.findMe(n); } else visitMine(n);
  }
  if (state.tab === "mine" && !current()) render();
}
function visitMine(n) {
  // Страница подписок X показывает заодно и профиль. У Threads такой страницы нет, открываем только профиль
  if (n === "r" || !myName(n)) return;
  for (const what of isOpen(n) ? [`${n}:@${myName(n)}`, myList(n)] : [NETS[n].tabs.some((t) => t.id === "following") ? myList(n) : `${n}:@${myName(n)}`])
    if (!visiting.has(what) && once(what)) visit(what);
}
// Мою страницу сеть не показала. Подписки могли не открыться, а сам профиль — открыться, пробуем его
async function mineFailed(what) {
  const n = what.split(":")[0], me = `${n}:@${myName(n)}`;
  await readMine(n);
  if (mine.got[n].person) return;
  if (isMyList(what) && once(me)) return visit(me);
  toast(`${NETS[n].name} не показал профиль @${myName(n)}. Проверьте имя или попробуйте позже`);
}
function mineScreen() {
  const nets = myNets(), people = nets.filter((n) => n !== "r"), write = writers().length;
  if (!nets.length) return { title: "Мой профиль", html: `<div class="sets"><div class="card">${rowHtml('data-do="go" data-to="accounts"', "Подключить соцсеть", "Здесь появятся ваши профили и подписки", "person")}</div></div>` };
  const mineRow = (n) => {
    const user = myName(n), p = mine.got[n]?.person, name = esc(NETS[n].name);
    if (!user) return `<button class="row who ${n}" data-do="whoAmI" data-net="${n}">${avatarHtml({ net: n, name: "?", avatar: "" })}<span><strong>${name}</strong><small>${visiting.has(`${n}:@`) ? "Узнаём ваше имя" : NETS[n].finds_me ? "Имя узнать не получилось. Нажмите, чтобы указать самому" : "Имя появится после загрузки ленты. Нажмите, чтобы указать самому"}</small></span></button>`;
    return `<button class="row who ${n}" data-do="person" data-id="${esc(`${n}:@${user}`)}">${avatarHtml(p || { net: n, name: user, avatar: "" })}<span><strong>${esc(p?.name || user)}</strong>
      <small>${esc(nick(n, user))} в ${name}${p?.followers != null ? `, ${short(p.followers)} читают` : !p && (visiting.has(myList(n)) || visiting.has(`${n}:@${user}`)) ? ". Загружаем профиль" : !p && NETS[n].finds_me && !visiting.has(`${n}:@`) ? ". Профиль не загрузился, проверьте имя" : ""}</small></span></button>`;
  };
  const part = (n) => {
    const got = mine.got[n], list = got?.people || [], what = myList(n), page = paging.get(what), all = got?.person?.follows;
    const busy = visiting.has(what) || page?.busy || !got;
    const note = n !== "r" && !myName(n) ? "" : busy ? "Загружаем" : !list.length ? `Подписок пока не видно.${n !== "r" ? ` <button class="inline" data-do="mySite" data-net="${n}">Открыть на сайте</button>${isOpen(n) ? "" : ` <button class="inline" data-do="whoAmI" data-net="${n}">Указать другое имя</button>`}` : ""}` : "";
    const partly = got?.guess && list.length && !busy ? `<p class="note">Полный список ${esc(NETS[n].name)} приложение не получило. Здесь авторы, чьи посты уже были в «Подписках».
      ${myName(n) ? `<button class="inline" data-do="mySite" data-net="${n}">Открыть на сайте</button> <button class="inline" data-do="whoAmI" data-net="${n}">Указать другое имя</button>` : ""}</p>` : "";
    return `<h2 class="sub">${esc(NETS[n].name)}${list.length ? `, ${got.guess ? "видно " : ""}${all > list.length ? `${list.length} из ${short(all)}` : list.length}` : ""}</h2>${partly}
      ${list.length ? `<div class="card">${list.map((p) => `<button class="row who ${n}" data-do="person" data-id="${esc(personId(p))}">${avatarHtml(p)}<span><strong>${esc(p.name)}</strong><small>${esc(nick(n, p.user))}</small></span></button>`).join("")}</div>` : ""}
      ${note ? `<p class="empty">${note}</p>` : ""}`;
  };
  const chip = (n, t) => `<button data-do="mineNet" data-net="${n}" aria-pressed="${(nets.includes(mine.net) ? mine.net : "") === n}">${t}</button>`;
  return { title: "Мой профиль", html: `<div class="sets">${write ? `<div class="mwrite"><button class="primary wide" data-do="compose">${icon("plus")}Написать пост</button></div>` : ""}
    ${people.length ? `<div class="card">${people.map(mineRow).join("")}</div>` : ""}
    <h2 class="msub">Мои подписки</h2>${nets.length > 1 ? `<div class="chips" role="group" aria-label="Чьи подписки показать">${chip("", "Все")}${nets.map((n) => chip(n, esc(NETS[n].name))).join("")}</div>` : ""}
    ${showing().map(part).join("")}</div>` };
}
const mineActions = {
  mineNet: (d) => { mine.net = d.net; render(); refocus(`.chips [data-net="${d.net}"]`); },
  mySite: (d) => Nets.page(d.net, NETS[d.net].profile.replace("{user}", encodeURIComponent(myName(d.net)))),
  whoAmI: (d) => openSheet(sheetHead(`Ваше имя в ${esc(NETS[d.net].name)}`) + `<form class="meform netform" data-net="${d.net}">${field("user", "Имя без собаки", `placeholder="anna_more" required`)}
    <p class="wrong" role="alert"></p><button class="primary wide">Сохранить</button></form>`),
};
document.addEventListener("submit", (e) => {
  if (!e.target.matches(".meform")) return;
  const { net } = e.target.dataset, user = new FormData(e.target).get("user").trim().replace(/^@/, "");
  if (!new RegExp(`^(?:${NETS[net].names})$`).test(`@${user}`)) return void (e.target.querySelector(".wrong").textContent = "Такого имени быть не может. Проверьте буквы.");
  closeSheet();
  for (const what of [`${net}:@${user}`, `${net}:@${user}/following`]) asked.delete(what); // человек ждёт ответа прямо сейчас
  asked.set(`${net}:@`, Date.now());
  if (myName(net).toLowerCase() === user.toLowerCase()) visitMine(net); else setMe(net, user);
  render();
});
