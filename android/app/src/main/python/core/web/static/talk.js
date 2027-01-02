// Комментарии и ответы на них. Под каждым комментарием сразу видны два ответа, остальные по кнопке.
const talk = { open: new Set(), asking: new Map(), spent: new Set() };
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
const commentHtml = (p, to = "") => `<div class="comment ${p.net}" ${p.flat ? "" : `data-post="${esc(p.id)}"`}>${to ? `<p class="meta">Ответ для @${esc(to)}</p>` : ""}
  <div class="by">${nameHtml(p)}<span class="time">${ago(p.ts)}</span></div>${contentHtml(p)}${!p.flat ? actsHtml(p) : p.likes && prefs.counts ? `<small class="liked">Нравится: ${tiny(p.likes)}</small>` : ""}</div>`;
function commentsHtml(list) {
  const who = new Map(list.map((p) => [p.id, p.user]));
  return branches(list).map(([p, direct, all]) => {
    const open = talk.open.has(p.id), shown = open ? all : all.slice(0, FEW);
    const left = all.length - shown.length + (talk.spent.has(p.id) ? 0 : Math.max(0, p.replies - direct.length));
    const label = talk.asking.has(p.id) ? "Загружаем ответы" : left ? `${shown.length ? "Ещё ответы" : "Показать ответы"}: ${tiny(left)}` : open && all.length > FEW ? "Скрыть ответы" : "";
    const button = label ? `<button class="unfold" data-do="${left ? "replies" : "foldReplies"}" data-id="${esc(p.id)}" ${talk.asking.has(p.id) ? "disabled" : ""}>${label}</button>` : "";
    return commentHtml(p) + (shown.length || button ? `<div class="kids">${shown.map((k) => commentHtml(k, k.up === p.id || k.flat ? "" : who.get(k.up))).join("")}${button}</div>` : "");
  }).join("");
}
const branchOf = (id) => branches(state.thread?.comments || []).find(([p]) => p.id === id);
function repliesDone({ comment, ok }) {
  const asked = talk.asking.get(comment);
  if (!asked) return;
  clearTimeout(asked.timer);
  talk.asking.delete(comment);
  if (current()?.arg !== asked.post) return;
  loadThread(asked.post).then(() => {
    if ((branchOf(comment)?.[1].length || 0) > asked.had) return;
    if (ok) talk.spent.add(comment); // сеть больше ничего не показала: ответы удалены или скрыты
    else toast("Ответы не загрузились. Попробуйте ещё раз.");
    render();
  });
}
const talkActions = {
  replies: (d) => {
    const [p, direct, all] = branchOf(d.id) || [];
    if (!p) return;
    const folded = !talk.open.has(p.id) && all.length > FEW;
    talk.open.add(p.id);
    if (p.replies > direct.length && !talk.spent.has(p.id)) {
      if (p.flat) {
        const post = current().arg;
        talk.asking.set(p.id, { post, had: direct.length, timer: setTimeout(() => repliesDone({ comment: p.id, ok: false }), 45e3) });
        Nets.replies(post, p.id);
      } else if (!folded) return actions.open({ id: p.id }); // у комментария есть своя страница со всеми ответами
    }
    render();
  },
  foldReplies: (d) => { talk.open.delete(d.id); render(); },
};
