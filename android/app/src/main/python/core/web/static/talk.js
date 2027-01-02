// Комментарии и ответы на них. Под каждым комментарием сразу видны два ответа, остальные по кнопке.
const talk = { open: new Set(), spent: new Set(), tried: new Set(), now: null, line: [] };
const FEW = 2;

// Раскладывает комментарии: [комментарий, его прямые ответы, вся ветка под ним]
function branches(list) {
  const known = new Set(list.map((p) => p.id)), kids = new Map(), roots = [];
  for (const p of list) {
    if (!p.up || p.up === p.id || !known.has(p.up)) roots.push(p);
    else if (kids.has(p.up)) kids.get(p.up).push(p);
    else kids.set(p.up, [p]);
  }
  const under = (p) => (kids.get(p.id) || []).flatMap((k) => [k, ...under(k)]);
  return roots.map((p) => [p, kids.get(p.id) || [], under(p)]);
}
const commentHtml = (p, to = "") => `<div class="comment ${p.net}" data-c="${esc(p.id)}" ${p.flat ? "" : `data-post="${esc(p.id)}"`}>${to ? `<p class="meta">Ответ для @${esc(to)}</p>` : ""}
  <div class="by">${nameHtml(p)}<span class="time">${ago(p.ts)}</span></div>${contentHtml(p)}${!p.flat ? actsHtml(p) : p.likes && prefs.counts ? `<small class="liked">Нравится: ${tiny(p.likes)}</small>` : ""}</div>`;
function commentsHtml(list) {
  const who = new Map(list.map((p) => [p.id, p.user]));
  return branches(list).map(([p, direct, all]) => {
    const open = talk.open.has(p.id), shown = open ? all : all.slice(0, FEW);
    const left = all.length - shown.length + (talk.spent.has(p.id) ? 0 : Math.max(0, p.replies - direct.length));
    const wait = (talk.now?.id === p.id && talk.now.tapped) || talk.line.some((n) => n.id === p.id);
    const label = wait ? "Загружаем ответы" : left ? `${shown.length ? "Ещё ответы" : "Показать ответы"}: ${tiny(left)}` : open && all.length > FEW ? "Скрыть ответы" : "";
    const button = label ? `<button class="unfold" data-do="${left ? "replies" : "foldReplies"}" data-id="${esc(p.id)}" ${wait ? "disabled" : ""}>${label}</button>` : "";
    return commentHtml(p) + (shown.length || button ? `<div class="kids">${shown.map((k) => commentHtml(k, k.up === p.id || k.flat ? "" : who.get(k.up))).join("")}${button}</div>` : "");
  }).join("");
}
const branchOf = (id) => branches(state.thread?.comments || []).find(([p]) => p.id === id);
// Ответы, у которых нет своей страницы, загружаем заранее и по одному: сначала у тех комментариев, что на экране и чуть ниже.
// quiet — попросили мы сами: новых страниц это не открывает, а о неудаче молчим
const AHEAD = 30; // столько комментариев одного поста раскрываем без спроса
function ask(id, quiet) {
  const post = current().arg;
  if (talk.now?.id === id && talk.now.post === post) { if (!quiet) talk.now.tapped = true; return; }
  if (!talk.now) send({ id, post, quiet });
  else if (!quiet) talk.line.push({ id, post });
}
function send(a) {
  talk.now = Object.assign(a, { tapped: !a.quiet, had: branchOf(a.id)?.[1].length || 0 });
  a.timer = setTimeout(() => repliesDone({ comment: a.id, ok: false }), a.quiet ? 15e3 : 45e3);
  Nets.replies(a.post, a.id, !!a.quiet);
}
const wants = (p, direct) => p.flat && p.replies > direct.length && !talk.spent.has(p.id);
const grown = (a) => (branchOf(a.id)?.[1].length || 0) > a.had;
function readAhead() {
  const route = current(), a = talk.now;
  if (a && !a.done && a.post === route?.arg && grown(a)) return void repliesDone({ comment: a.id, ok: true }); // ответы уже видны, сообщения не ждём
  if (a) return;
  talk.line = talk.line.filter((n) => n.post === route?.arg);
  if (route?.name !== "post") return;
  const next = talk.line.shift();
  if (next) { send(next); return render(); }
  if (Native.saver() || state.thread?.id !== route.arg) return;
  const all = branches(state.thread.comments), edge = innerHeight * 2;
  if (all.filter(([p]) => talk.tried.has(p.id)).length >= AHEAD) return;
  const boxes = new Map([...document.querySelectorAll("#talk [data-do=replies]")].map((b) => [b.dataset.id, b.getBoundingClientRect()]));
  const near = all.find(([p, direct]) => wants(p, direct) && !direct.length && !talk.tried.has(p.id) && boxes.get(p.id)?.bottom > 0 && boxes.get(p.id).top < edge);
  if (near) ask(near[0].id, true);
}
function repliesDone({ comment, ok }) {
  const a = talk.now;
  if (!a || a.id !== comment || a.done) return;
  a.done = true;
  clearTimeout(a.timer);
  const here = () => current()?.arg === a.post;
  (here() ? loadThread(a.post) : Promise.resolve()).catch(() => {}).then(() => {
    talk.now = null;
    if (here()) {
      const busy = visiting.has(a.post); // страница ещё загружается, и ответ мог быть не про нас
      if (grown(a) || (a.quiet && !busy)) talk.tried.add(comment);
      if (!grown(a) && a.tapped) {
        if (a.quiet) talk.line.unshift({ id: comment, post: a.post }); // пока просили сами, человек нажал кнопку
        else if (ok && !busy) talk.spent.add(comment); // сеть больше ничего не показала: ответы удалены или скрыты
        else toast("Ответы не загрузились. Попробуйте ещё раз.");
      }
      render();
    }
    setTimeout(readAhead, 400);
  });
}
// Меняем только комментарии: видео в посте не начинается заново, а строка, которую читают, остаётся на месте
function patchTalk(html) {
  const box = $("#talk"), top = $("#screen").getBoundingClientRect().top;
  const el = [...box.querySelectorAll("[data-c]")].find((c) => c.getBoundingClientRect().bottom > top), was = el?.getBoundingClientRect().top;
  box.innerHTML = html;
  const now = el && box.querySelector(`[data-c="${CSS.escape(el.dataset.c)}"]`);
  const move = now ? now.getBoundingClientRect().top - was : 0;
  if (Math.abs(move) >= 1) $("#screen").scrollTop += move;
  watchVideos();
}
const talkActions = {
  replies: (d) => {
    const [p, direct, all] = branchOf(d.id) || [];
    if (!p) return;
    const folded = !talk.open.has(p.id) && all.length > FEW;
    talk.open.add(p.id);
    if (p.replies > direct.length && !talk.spent.has(p.id)) {
      if (p.flat) ask(p.id);
      else if (!folded) return actions.open({ id: p.id }); // у комментария есть своя страница со всеми ответами
    }
    render();
  },
  foldReplies: (d) => { talk.open.delete(d.id); render(); },
};
