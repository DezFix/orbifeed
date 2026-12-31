// «Главное» в «Подписках» и порции в «Для меня»: лента, у которой есть конец.
// Отбирает ядро (store.pick). Здесь — что человек делает с постами и что показать, когда они закончились.
const isShort = () => prefs.pace === "main";
const picked = { count: 0, least: 0, end: "" }; // end — последний пост порции в «Для меня»
const PART = 30;

// ---------- Что человеку интересно ----------
// Всё остаётся на телефоне. Копим и отдаём ядру пачкой, чтобы не будить его на каждый пост
const signals = { list: [], shown: new Set(), look: null, timer: 0 };
function signal(kind, id) {
  if (!id || (id.includes(":@") && isMe(id))) return;
  signals.list.push([kind, id]);
  signals.timer ||= setTimeout(sendSignals, 20e3);
}
function sendSignals() {
  clearTimeout(signals.timer);
  signals.timer = 0;
  if (signals.list.length) api("signals", { events: signals.list.splice(0) }).catch(() => {});
}
// Лента остановилась: запоминаем, на каком посте
function lookStart() {
  const s = $("#screen").getBoundingClientRect(), all = $("#list")?.children;
  if (!all) return;
  for (let i = firstIndex(); i < all.length && all[i].getBoundingClientRect().top < s.bottom - 80; i++) {
    const id = all[i].dataset.post;
    if (!signals.shown.has(id)) { signals.shown.add(id); signal("shown", id); }
  }
  const post = document.elementFromPoint(s.left + s.width / 2, s.top + s.height * 0.4)?.closest("#list [data-post]");
  signals.look = post && { id: post.dataset.post, at: Date.now() };
}
// Поехала дальше: если задержались дольше, чем нужно на беглый взгляд, пост читали
function lookEnd() {
  const { look } = signals;
  signals.look = null;
  if (!look) return;
  const sec = (Date.now() - look.at) / 1000, need = Math.min(15, 4 + (state.posts.get(look.id)?.text.length || 0) / 40);
  if (sec >= need && sec < 180) signal("read", look.id); // дольше трёх минут — телефон просто отложили
}

// ---------- Конец ленты ----------
async function pickPosts(left, least = 0) {
  const got = await api("rest", { left, least });
  picked.count = got.count;
  await loadFeed("subs");
}
// Сеть закончила загрузку. Решаем сразу, не дожидаясь медленных, но оставляем им место
async function pickAfter(left) {
  if (left) return pickPosts(left);
  const { gap } = await api("rest"), nets = feeding("subs").filter((n) => !isOpen(n) && !stopped(n) && !state.trouble[n]);
  // Давно не заходили: первая страница X и Threads покрывает только последний час, поэтому один раз листаем глубже
  if (gap > 2 * 3600 && nets.length) { await pickPosts(1); deeper(nets, 0); } else await pickPosts(0);
}
function deeper(nets, least) {
  if (paging.get("subs")?.busy) return;
  const p = { busy: true, wait: nets.length, len: countOf("subs"), empty: 0 };
  p.timer = setTimeout(() => { if (p.busy) { p.busy = false; deeperDone(); } }, 40e3);
  picked.least = least;
  paging.set("subs", p);
  if (onFeed()) render();
  Nets.more("subs", nets);
}
async function deeperDone() {
  const had = state.lists.subs.length, { least } = picked;
  paging.delete("subs");
  await pickPosts(0, least);
  if (onFeed()) render();
  if (least && state.lists.subs.length === had) toast("Постов постарше соцсети не прислали");
}
// «Для меня»: показываем порцию, дальше по кнопке
function portion(list) {
  if (!isShort() || !list.length) return list;
  let i = list.findIndex((p) => p.id === picked.end);
  if (i >= 0 && i < PART - 1) i = -1; // посты ещё приходят: добираем порцию
  if (i < 0) {
    const place = prefs.keepPlace && !state.placed.me && prefs.places.me, at = place ? list.findIndex((p) => p.id === place.id) : 0;
    i = Math.min(list.length - 1, Math.max(PART - 1, at + 10));
    picked.end = list[i].id;
  }
  return list.slice(0, i + 1);
}
// Продвигает конец порции по ещё не виденным постам. false — их больше нет
function nextPortion(any = false) {
  const list = visible(state.lists.me), i = list.findIndex((p) => p.id === picked.end), last = any ? list.length - 1 : list.findLastIndex((p) => p.now);
  if (last <= i) return false;
  picked.end = list[Math.min(i + PART, last)].id;
  render();
  return true;
}
function endHtml() {
  const row = (d, text, kind = "secondary") => `<button class="${kind} wide" data-do="${d}">${text}</button>`;
  if (paging.get(state.feed)?.busy) return "Загружаем ещё";
  if (state.feed === "me") return `<strong>Порция закончилась</strong>${row("nextPart", "Показать ещё")}`;
  return `<strong>Вы всё посмотрели</strong>${picked.count ? row("goRest", `Показать остальные: ${picked.count}`) : ""}${row("older", "Загрузить постарше")}`;
}

// ---------- Остальные посты ----------
const rest = { list: [], n: 0 };
async function loadRest(n) {
  const list = remember(await api(`feed/subs?part=rest&n=${n}`));
  await moving;
  Object.assign(rest, { list, n });
  if (current()?.name === "rest") render();
}
function restScreen() {
  const list = visible(rest.list);
  return { title: "Остальные посты", html: list.map((p) => postHtml(p)).join("") + `<div class="empty end">${!rest.n ? "Загружаем посты" : rest.list.length >= rest.n ? `<button class="secondary wide" data-do="restMore">Показать ещё</button>` : list.length ? "<strong>Это всё</strong>" : "Здесь пока пусто."}</div>` };
}
const NO_NETS = "Сейчас загрузить неоткуда: войдите в соцсеть или подождите";
const mainActions = {
  goRest: () => { Object.assign(rest, { list: [], n: 0 }); go("rest"); loadRest(PART); },
  restMore: () => loadRest(rest.n + PART),
  older: () => {
    const nets = feeding("subs").filter((n) => !stopped(n));
    if (nets.length) deeper(nets, 10); else toast(NO_NETS);
  },
  nextPart: () => {
    if (nextPortion()) return;
    paging.delete("me");
    maybeMore(true);
    if (paging.get("me")?.busy) render(); else toast(NO_NETS);
  },
  taste: (d) => {
    signal(d.kind, d.id);
    sendSignals();
    closeSheet();
    toast(d.kind === "more" ? "Посты этого автора будут чаще попадать в «Главное»" : "Посты этого автора будут реже попадать в «Главное»");
  },
};
