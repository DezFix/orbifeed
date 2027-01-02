// Рилсы: ролики на весь экран, листаются вверх и вниз. Играет один, заранее загружается только следующий.
const reels = { kind: "subs", lists: { subs: [], me: [] }, at: {}, last: {}, busy: {}, more: {}, empty: {}, trouble: "", sound: true, covered: false, live: null, tap: 0 };
const REELS_FEED = { subs: "subs", me: "reels" }; // в «Подписках» это ролики из обычной ленты подписок
const reelNets = () => NET_IDS.filter((n) => NETS[n].feeds.includes("reels") && state.on[n]);
const hasReels = () => state.tab === "reels" || NET_IDS.some((n) => NETS[n].feeds.includes("reels") && (state.on[n] || lost(n)));
const onReels = () => state.tab === "reels" && !current();
const reelList = () => reels.lists[reels.kind].filter((p) => !prefs.mutedUsers.includes(personId(p).toLowerCase()));
const reelPost = (el) => state.posts.get(el?.dataset.reel);

// ---------- Вид ----------
function reelActs(p) {
  const b = (name, ic, label, n, on) => `<button data-do="${name}" data-id="${esc(p.id)}" ${name === "share" ? `data-url="${esc(p.url)}"` : ""} class="${name}" aria-label="${label}${n ? ` ${n}` : ""}" ${on === undefined ? "" : `aria-pressed="${!!on}"`}>${icon(ic)}${n ? `<span>${n}</span>` : ""}</button>`;
  return b("like", "like", "Нравится", prefs.counts && p.likes ? tiny(p.likes) : "", p.liked) + b("open", "reply", "Комментарии", p.replies ? tiny(p.replies) : "") +
    b("share", "out", "Поделиться", "") + b("save", "save", p.saved ? "Убрать из сохранённого" : "Сохранить", "", p.saved) +
    b("reelDownload", "down", "Скачать видео", "") + b("more", "more", "Ещё", "");
}
// Описание свёрнуто до двух строк, теги видны сразу: по ним понятно, о чём ролик
function aboutHtml(p) {
  if (!p.text) return `<small class="rmusic">Автор не добавил описание</small>`;
  const tags = [...new Set(p.text.match(/(?<![\p{L}\p{N}&/])#[\p{L}\p{N}_]+/gu) || [])], long = p.text.length > 64 || p.text.includes("\n");
  return `<div class="rabout"><div class="rtext" data-do="reelText">${textBlock(p.id, p.net, p.text, p.lang)}</div>${tags.length ? `<div class="rtags">${tags.map((t) => `<button data-do="tag" data-text="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : ""}
    ${long ? `<button class="rmore" data-do="reelText" aria-expanded="false">Показать всё описание</button>` : ""}</div>`;
}
function reelHtml(p) {
  const m = p.media[0], tall = m.w && m.h && m.h / m.w > 1.5;
  return `<section class="reel ${p.net} ${tall ? "tall" : ""}" data-reel="${esc(p.id)}" aria-label="Ролик: ${esc(p.name)}">
    ${m.poster ? `<img src="${esc(m.poster)}" alt="" loading="lazy" decoding="async">` : ""}<video playsinline loop preload="none" tabindex="-1"></video>
    <button class="rtap" data-do="reelTap" aria-label="Остановить или продолжить"><span class="play" hidden></span></button>
    <div class="racts" data-racts="${esc(p.id)}">${reelActs(p)}</div>
    <div class="rinfo"><button class="rwho" data-do="person" data-id="${esc(personId(p))}">${avatarHtml(p)}<strong>${esc(p.name)}</strong></button>
      ${aboutHtml(p)}${p.music ? `<small class="rmusic">${esc(p.music)}</small>` : ""}</div>
    <div class="rbar"><span class="rtime" aria-hidden="true"></span><i></i><input type="range" min="0" max="1000" value="0" aria-label="Место в ролике"></div></section>`;
}
function reelsNote() {
  const nets = NET_IDS.filter((n) => NETS[n].feeds.includes("reels")), net = nets[0], name = esc(NETS[net].name);
  if (!reelNets().length) return `<p>Рилсы появятся после входа.</p><button class="primary" data-do="login" data-net="${net}">Войти в ${name}</button>`;
  if (stopped(net)) return `<p>${esc(stopText(net))}</p><button class="primary" data-do="page" data-net="${net}" data-page="home">Открыть ${name}</button>`;
  if (reels.busy[reels.kind] || reels.more[reels.kind]) return `<p role="status">Загружаем ролики</p>`;
  const again = `<button class="primary" data-do="reelsRefresh">Обновить</button>`;
  if (reels.trouble) return `<p>${reels.trouble === "old" ? "Обновите Android System WebView в Google Play." : "Ролики не загрузились."}</p>${again}`;
  if (reelList().length) return `<p>Пока это всё.</p>${again}`;
  return reels.kind === "subs" ? `<p>В подписках пока нет новых роликов.</p><button class="primary" data-do="reelsKind" data-to="me">Открыть «Для меня»</button>` : `<p>Новых роликов пока нет.</p>${again}`;
}
const reelsScreen = () => ({ title: "Рилсы", start: reelsStart, patch: reelsPatch, html: `<div class="rtop"><div><button class="iconbtn" data-do="reelsSound" id="rsound"></button>
    <div class="rtabs" role="group" aria-label="Рилсы">${[["subs", "Подписки"], ["me", "Для меня"]].map(([k, t]) => `<button data-do="reelsKind" data-to="${k}" aria-pressed="${reels.kind === k}">${t}</button>`).join("")}</div>
    <button class="iconbtn" data-do="reelsRefresh" aria-label="Обновить">${icon("refresh")}</button></div></div>${reelList().map(reelHtml).join("")}<section class="reel rend" id="rend">${reelsNote()}</section>` });

// ---------- Что играет ----------
let reelWatcher = null;
function drawSound() {
  const b = $("#rsound");
  if (!b) return;
  b.innerHTML = icon(reels.sound ? "sound" : "mute");
  b.setAttribute("aria-label", reels.sound ? "Выключить звук" : "Включить звук");
}
function reelsStart() {
  reelWatcher?.disconnect();
  reelWatcher = new IntersectionObserver((all) => all.forEach((e) => { if (e.intersectionRatio >= 0.6) reelShow(e.target); }), { root: $("#screen"), threshold: 0.6 });
  reels.live = null;
  drawSound();
  const last = $(`.reel[data-reel="${CSS.escape(reels.last[reels.kind] || "")}"]`);
  $("#screen").scrollTop = last ? last.offsetTop : 0;
  document.querySelectorAll(".reel").forEach((el) => reelWatcher.observe(el));
}
// Добавляем новое в конец, чтобы не сбить то, что уже смотрят
function reelsPatch() {
  const list = reelList(), want = new Set(list.map((p) => p.id)), end = $("#rend");
  document.querySelectorAll(".reel[data-reel]").forEach((el) => { if (!want.has(el.dataset.reel)) { reelDrop(el); el.remove(); } });
  const have = new Set([...document.querySelectorAll(".reel[data-reel]")].map((el) => el.dataset.reel));
  // Экран держится за тот же ролик. Если ждали на последней странице, показываем первый из новых
  let stay = reels.live?.isConnected && reels.live !== end ? reels.live : null;
  const came = list.some((p) => !have.has(p.id));
  for (const p of list) if (!have.has(p.id)) {
    const el = document.createRange().createContextualFragment(reelHtml(p)).firstElementChild;
    end.before(el);
    reelWatcher.observe(el);
    stay ||= el;
  }
  if (came) $("#screen").scrollTop = stay.offsetTop;
  const note = reelsNote();
  if (end.html !== note) { end.html = note; end.innerHTML = note; }
  document.querySelectorAll(".rtabs button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.to === reels.kind));
  drawSound();
  watchTexts();
}
function reelDrop(el) {
  const v = el?.querySelector("video");
  if (!v?.hasAttribute("src")) return;
  v.pause();
  v.removeAttribute("src");
  v.load(); // освобождает память и обрывает загрузку
  el.classList.remove("on");
}
function reelLoad(el) {
  const v = el?.querySelector("video"), p = reelPost(el);
  if (!v || !p || v.hasAttribute("src")) return v;
  v.src = videoUrl(p.media[0].url);
  v.preload = "auto";
  if (v.ready) return v;
  v.ready = true;
  const play = el.querySelector(".play");
  v.addEventListener("playing", () => { el.classList.add("on"); play.hidden = true; if (reels.live === el && !Native.saver()) reelLoad(el.nextElementSibling); });
  v.addEventListener("pause", () => { if (reels.live === el && !el.seeking && v.hasAttribute("src")) play.hidden = false; });
  v.addEventListener("timeupdate", () => {
    const part = v.duration ? v.currentTime / v.duration : 0;
    if (!el.seeking) reelBar(el, part);
    if (part > 0.6 && !el.watched) { el.watched = true; signal("media", p.id); }
  });
  v.addEventListener("error", () => { if (v.hasAttribute("src") && reels.live === el) toast("Ролик не загрузился. Листайте дальше или обновите рилсы."); });
  return v;
}
function reelBar(el, part) {
  el.querySelector(".rbar i").style.transform = `scaleX(${part})`;
  el.querySelector(".rbar input").value = part * 1000;
}
// Полоску ведут пальцем: показываем время, ролик догоняет. Отпустили — играет дальше, если играл
$("#screen").addEventListener("input", (e) => {
  const el = e.target.closest(".rbar") && e.target.closest(".reel"), v = el?.querySelector("video");
  if (!v?.duration) return;
  const part = e.target.value / 1000;
  if (!el.seeking) { el.seeking = true; el.goOn = !v.paused; el.classList.add("seeking"); v.pause(); }
  v.currentTime = Math.min(part * v.duration, v.duration - 0.1);
  reelBar(el, part);
  el.querySelector(".rtime").textContent = `${clock(part * v.duration)} / ${clock(v.duration)}`;
});
$("#screen").addEventListener("change", (e) => {
  const el = e.target.closest(".rbar") && e.target.closest(".reel");
  if (!el?.seeking) return;
  el.seeking = false;
  el.classList.remove("seeking");
  if (el.goOn && reels.live === el) reelPlay();
});
function reelShow(el) {
  if (reels.live === el || !onReels()) return;
  reels.live = el;
  const p = reelPost(el), near = [el, el.nextElementSibling];
  document.querySelectorAll(".reel").forEach((x) => { if (!near.includes(x)) reelDrop(x); else if (x !== el) x.querySelector("video")?.pause(); });
  const all = [...document.querySelectorAll(".reel")];
  if (all.indexOf(el) >= all.length - 4) reelsMore();
  if (!p) return;
  reels.last[reels.kind] = p.id;
  if (reels.kind === "me") api("reels/seen", { ids: [p.id] }).catch(() => {});
  signal("shown", p.id);
  reelLoad(el);
  reelPlay();
}
function reelPlay() {
  const v = reels.live?.querySelector("video");
  if (!v?.hasAttribute("src") || reels.covered || document.hidden || !onReels()) return;
  v.muted = !reels.sound;
  v.play().catch((e) => {
    if (e.name !== "NotAllowedError" || v.muted) return;
    reels.sound = false; // звук без нажатия запрещён: играем без него
    drawSound();
    reelPlay();
  });
}
const reelPause = () => reels.live?.querySelector("video")?.pause();
function reelsLeave() {
  document.querySelectorAll(".reel").forEach(reelDrop);
  reelWatcher?.disconnect();
  reels.live = null;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) reelPlay(); });

// ---------- Загрузка ----------
async function loadReels(kind = reels.kind) {
  const got = remember(await api(`reels/${kind}`)), known = new Map(got.map((p) => [p.id, p])), list = reels.lists[kind];
  const have = new Set(list.map((p) => p.id));
  reels.lists[kind] = [...list.map((p) => known.get(p.id) || p), ...got.filter((p) => !have.has(p.id))];
  await moving;
  if (onReels() && kind === reels.kind) render();
  return reels.lists[kind].length - list.length;
}
function reelsWait(what, kind) {
  clearTimeout(reels[what][kind]);
  reels[what][kind] = setTimeout(() => { reels[what][kind] = 0; if (onReels()) render(); }, what === "busy" ? 180e3 : 45e3);
}
function reelsRefresh() {
  const kind = reels.kind, nets = reelNets().filter((n) => !stopped(n));
  if (!nets.length || reels.busy[kind]) return;
  Object.assign(reels, { trouble: "" });
  reels.at[kind] = Date.now();
  reels.empty[kind] = 0;
  reelsWait("busy", kind);
  // Эту ленту уже загружает главный экран: ждём его, а не начинаем заново
  if (kind === "me" || !nets.some((n) => state.busy[n])) Nets.refresh(REELS_FEED[kind], nets);
  render();
}
function reelsMore() {
  const kind = reels.kind, nets = reelNets().filter((n) => !stopped(n));
  if (!nets.length || reels.busy[kind] || reels.more[kind] || reels.empty[kind] >= 2) return;
  reelsWait("more", kind);
  Nets.more(REELS_FEED[kind], nets);
  render();
}
// Возвращает true, если событие относится только к рилсам
function reelsStatus({ net, feed, state: s }) {
  const kind = feed === "reels" ? "me" : "subs";
  if (!NETS[net].feeds.includes("reels")) return false;
  clearTimeout(reels.busy[kind]);
  reels.busy[kind] = 0;
  if (kind === reels.kind) reels.trouble = s === "done" || s === "login" ? "" : s;
  if (s !== "done") reels.at[kind] = 0;
  if (reels.at[kind] || onReels()) loadReels(kind).then(() => { if (onReels() && kind === reels.kind && s === "done" && !reelList().length) reelsMore(); });
  return feed === "reels";
}
async function reelsMoreDone(what) {
  const kind = what === "reels" ? "me" : "subs";
  if (!["reels", "subs"].includes(what) || !reels.more[kind]) return what === "reels";
  clearTimeout(reels.more[kind]);
  reels.more[kind] = 0;
  const came = await loadReels(kind);
  reels.empty[kind] = came ? 0 : (reels.empty[kind] || 0) + 1;
  if (onReels() && kind === reels.kind) {
    render();
    const all = [...document.querySelectorAll(".reel")];
    if (!came && all.indexOf(reels.live) >= all.length - 2) reelsMore();
  }
  return what === "reels";
}
async function openReels() {
  const kind = reels.kind, old = Date.now() - Math.max(reels.at[kind] || 0, kind === "subs" ? state.fetched.subs || 0 : 0) > 10 * 60e3;
  if (old) { reels.lists[kind] = []; delete reels.last[kind]; }
  await loadReels(kind);
  if (!onReels() || kind !== reels.kind) return;
  if (old) reelsRefresh(); else if (!reelList().length) reelsMore();
}
const forgetReels = () => { Object.assign(reels, { lists: { subs: [], me: [] }, at: {}, last: {}, empty: {}, trouble: "" }); };

const reelsActions = {
  reelsRefresh,
  reelsKind: (d, from) => {
    if (reels.kind === d.to) return;
    reelsLeave();
    Object.assign(reels, { kind: d.to, trouble: "" });
    render();
    slide(d.to === "me" ? 1 : -1, from);
    openReels();
  },
  reelsSound: () => { reels.sound = !reels.sound; drawSound(); const v = reels.live?.querySelector("video"); if (v) v.muted = !reels.sound; },
  reelDownload: (d) => { const p = state.posts.get(d.id); Native.save(p.media[0].url, `instagram_${p.user}_${p.key}.mp4`); },
  reelText: (d, from, el) => {
    const box = el.closest(".rabout"), on = box.classList.toggle("open"), more = box.querySelector(".rmore");
    if (more) { more.textContent = on ? "Свернуть" : "Показать всё описание"; more.setAttribute("aria-expanded", on); }
    if (!on) box.querySelector(".rtext").scrollTop = 0;
  },
  // Одно касание — пауза, два — лайк
  reelTap: () => {
    const el = reels.live, v = el?.querySelector("video");
    if (!v) return;
    if (reels.tap) {
      clearTimeout(reels.tap);
      reels.tap = 0;
      if (!reelPost(el).liked) actions.like({ id: el.dataset.reel });
      return;
    }
    reels.tap = setTimeout(() => { reels.tap = 0; if (v.paused) reelPlay(); else v.pause(); }, 260);
  },
};
