// Просмотр фото и видео на весь экран: листать, увеличивать, смахнуть вниз, сохранить.
const MEDIA = new Map(); // id поста или цитаты -> { media, name }
const played = new Map(); // адрес видео -> секунда, на которой остановились
const sized = (url, size) => (url.startsWith("https://pbs.twimg.com/media/") ? `${url.split("?")[0]}?name=${size}` : url);
const VIA_CORE = NET_IDS.flatMap((n) => NETS[n].media_hosts);
const videoUrl = (url) => (VIA_CORE.some((h) => new URL(url).hostname.endsWith(h)) ? `/media?u=${encodeURIComponent(url)}` : url);
const clock = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, "0")}`;
const view = { open: false, items: [], i: 0, s: 1, x: 0, y: 0, speed: 1, wide: false, points: new Map(), start: null, tap: 0 };
const slideEl = () => $("#viewer").querySelectorAll(".slide")[view.i];
const mediaEl = () => slideEl()?.firstElementChild;
const videoEl = () => { const m = mediaEl(); return m?.tagName === "VIDEO" ? m : null; };

// Телефон на боку: убираем строку состояния и кнопки, чтобы видео досталось всё место
const lying = matchMedia("(orientation: landscape)");
const cinema = () => Native.cinema(view.open && lying.matches);
lying.addEventListener("change", () => { if (view.open) { cinema(); settleSlide(); } });

function openViewer(key, i) {
  const from = MEDIA.get(key);
  if (!from) return;
  document.querySelectorAll("#screen video").forEach((v) => v.pause());
  Object.assign(view, { open: true, items: from.media, name: from.name, i: Number(i), speed: 1, wide: false, last: document.activeElement });
  const v = $("#viewer");
  v.innerHTML = `<div class="track">${view.items.map((m) => `<div class="slide">${m.type === "photo"
    ? `<img src="${esc(sized(m.url, "large"))}" alt="${esc(m.alt)}" draggable="false">`
    : `<video src="${esc(videoUrl(m.url))}" ${m.poster ? `poster="${esc(m.poster)}"` : ""} preload="none" playsinline ${m.type === "gif" ? "loop muted" : ""}></video>`}</div>`).join("")}</div>
    <div class="vtop vui"><button class="iconbtn" data-do="closeViewer" aria-label="Закрыть">${icon("close")}</button><span id="vcount" role="status"></span>
      <button class="iconbtn" data-do="saveMedia" aria-label="Сохранить на телефон">${icon("down")}</button></div>
    <div class="vbottom vui"><p id="valt"></p><div id="vbar" hidden><button class="iconbtn" data-do="playPause" id="vplay" aria-label="Пауза">${icon("pause")}</button>
      <span id="vnow">0:00</span><input type="range" id="vseek" min="0" max="1000" value="0" aria-label="Место в видео"><span id="vlen"></span>
      <button class="vtext" data-do="speed" id="vspeed" aria-label="Скорость">1×</button><button class="iconbtn" data-do="rotate" aria-label="Повернуть экран">${icon("rotate")}</button></div></div><div id="vhint" aria-hidden="true"></div>`;
  v.hidden = false;
  v.classList.remove("bare");
  cinema();
  setInert(true);
  v.querySelectorAll("video").forEach((el) => {
    el.addEventListener("error", () => { if (view.open && el === videoEl()) $("#valt").textContent = "Видео не загрузилось. Ссылки на видео со временем устаревают: обновите ленту и откройте пост снова."; });
    el.addEventListener("timeupdate", drawClock);
    for (const e of ["play", "pause", "loadedmetadata"]) el.addEventListener(e, drawClock);
  });
  anim(v, [{ opacity: 0 }, { opacity: 1 }], 160);
  showSlide(view.i, false);
  v.querySelector("button").focus({ preventScroll: true });
}
function showSlide(i, moving = true) {
  const old = videoEl();
  if (old) { played.set(old.src, old.currentTime); old.pause(); }
  if (mediaEl()) mediaEl().style.transform = "";
  Object.assign(view, { i: Math.max(0, Math.min(view.items.length - 1, i)), s: 1, x: 0, y: 0 });
  const track = $("#viewer .track");
  track.style.transition = moving && motion() ? "transform .22s ease-out" : "none";
  track.style.transform = `translateX(${-100 * view.i}%)`;
  const m = view.items[view.i], v = videoEl();
  $("#vcount").textContent = view.items.length > 1 ? `${view.i + 1} из ${view.items.length}` : "";
  $("#valt").textContent = m.alt || "";
  $("#vbar").hidden = !v || m.type === "gif";
  if (!v) return;
  if (m.type === "video") { v.muted = false; v.playbackRate = view.speed; const at = played.get(v.src); if (at) v.currentTime = at; }
  v.play().catch(() => {});
}
// После поворота прежний сдвиг и увеличение уже не подходят к новым размерам
function settleSlide() { Object.assign(view, { s: 1, x: 0, y: 0 }); if (mediaEl()) mediaEl().style.transform = ""; }
function drawClock() {
  const v = videoEl();
  if (!v || !view.open) return;
  const len = v.duration || view.items[view.i].sec || 0;
  $("#vnow").textContent = clock(v.currentTime);
  $("#vlen").textContent = clock(len);
  if (!$("#vseek").matches(":active")) $("#vseek").value = len ? (v.currentTime / len) * 1000 : 0;
  $("#vplay").innerHTML = icon(v.paused ? "play" : "pause");
  $("#vplay").setAttribute("aria-label", v.paused ? "Смотреть" : "Пауза");
}
function closeViewer() {
  const v = videoEl();
  if (v) played.set(v.src, v.currentTime);
  view.open = false;
  view.points.clear();
  clearTimeout(view.hold);
  if (view.wide) Native.landscape(false);
  cinema();
  setInert(false);
  const box = $("#viewer"), hide = () => { box.hidden = true; box.innerHTML = ""; box.style.cssText = ""; };
  box.querySelectorAll("video").forEach((el) => el.pause());
  const out = anim(box, [{ opacity: 1 }, { opacity: 0 }], 140, true);
  if (out) out.onfinish = () => { if (!view.open) hide(); out.cancel(); }; else hide();
  if (view.last?.isConnected) view.last.focus({ preventScroll: true });
}
function hint(text) {
  $("#vhint").textContent = text;
  $("#vhint").classList.add("show");
  clearTimeout(hint.timer);
  hint.timer = setTimeout(() => $("#vhint")?.classList.remove("show"), 600);
}
function place() {
  const m = mediaEl(), box = slideEl().getBoundingClientRect();
  const maxX = Math.max(0, (m.offsetWidth * view.s - box.width) / 2), maxY = Math.max(0, (m.offsetHeight * view.s - box.height) / 2);
  view.x = Math.max(-maxX, Math.min(maxX, view.x));
  view.y = Math.max(-maxY, Math.min(maxY, view.y));
  m.style.transform = view.s === 1 ? "" : `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
}
function zoomTo(scale, cx, cy) {
  const box = slideEl().getBoundingClientRect(), px = cx - box.left - box.width / 2, py = cy - box.top - box.height / 2;
  const next = Math.max(1, Math.min(6, scale)), k = next / view.s;
  view.x = px - (px - view.x) * k;
  view.y = py - (py - view.y) * k;
  view.s = next;
  place();
}
const spread = () => { const [a, b] = [...view.points.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

$("#viewer").addEventListener("pointerdown", (e) => {
  if (e.target.closest(".vui")) return;
  view.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
  $("#viewer").setPointerCapture(e.pointerId);
  clearTimeout(view.hold);
  if (view.points.size === 2) { view.pinch = { ...spread(), s: view.s }; view.start = null; return; }
  view.start = { x: e.clientX, y: e.clientY, at: Date.now(), vx: view.x, vy: view.y, axis: "" };
  const v = videoEl();
  if (v && view.items[view.i].type === "video") view.hold = setTimeout(() => { if (view.start && !view.start.axis) { view.fast = true; v.playbackRate = 2; hint("2×"); } }, 450);
});
$("#viewer").addEventListener("pointermove", (e) => {
  if (!view.points.has(e.pointerId)) return;
  view.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (view.points.size === 2 && view.pinch && !videoEl()) { const now = spread(); return zoomTo(view.pinch.s * (now.d / view.pinch.d), now.x, now.y); }
  const st = view.start;
  if (!st || view.fast) return;
  const dx = e.clientX - st.x, dy = e.clientY - st.y;
  if (!st.axis) {
    if (Math.hypot(dx, dy) < 10) return;
    clearTimeout(view.hold);
    st.axis = view.s > 1 ? "pan" : Math.abs(dx) > Math.abs(dy) ? "x" : "y";
  }
  if (st.axis === "pan") { view.x = st.vx + dx; view.y = st.vy + dy; return place(); }
  const track = $("#viewer .track");
  track.style.transition = "none";
  if (st.axis === "x") {
    const edge = (view.i === 0 && dx > 0) || (view.i === view.items.length - 1 && dx < 0);
    track.style.transform = `translateX(calc(${-100 * view.i}% + ${edge ? dx / 3 : dx}px))`;
  } else {
    track.style.transform = `translate(${-100 * view.i}%, ${dy}px)`;
    $("#viewer").style.background = `rgb(8 13 17 / ${Math.max(0.25, 1 - Math.abs(dy) / 500)})`;
  }
});
function pointerEnd(e) {
  if (!view.points.delete(e.pointerId)) return;
  clearTimeout(view.hold);
  if (view.pinch) { if (view.points.size) return; view.pinch = null; view.start = null; return; }
  const st = view.start;
  view.start = null;
  if (!st) return;
  if (view.fast) { view.fast = false; const v = videoEl(); if (v) v.playbackRate = view.speed; return; }
  const dx = e.clientX - st.x, dy = e.clientY - st.y, quick = Date.now() - st.at < 250;
  if (st.axis === "x") return showSlide(view.i + (Math.abs(dx) > innerWidth / 4 || (quick && Math.abs(dx) > 40) ? -Math.sign(dx) : 0));
  if (st.axis === "y") {
    if (e.type === "pointerup" && (Math.abs(dy) > 120 || (quick && Math.abs(dy) > 50))) return closeViewer();
    $("#viewer").style.background = "";
    const track = $("#viewer .track");
    track.style.transition = "transform .18s";
    track.style.transform = `translateX(${-100 * view.i}%)`;
    return;
  }
  if (st.axis || e.type !== "pointerup") return;
  // Два касания: фото увеличить, видео перемотать на 10 секунд
  if (Date.now() - view.tap < 280) {
    view.tap = 0;
    clearTimeout(view.single);
    const v = videoEl();
    if (!v) return view.s > 1 ? showSlide(view.i, false) : zoomTo(2.5, e.clientX, e.clientY);
    const back = e.clientX < innerWidth / 2;
    v.currentTime = Math.max(0, v.currentTime + (back ? -10 : 10));
    return hint(back ? "−10 с" : "+10 с");
  }
  view.tap = Date.now();
  view.single = setTimeout(() => $("#viewer").classList.toggle("bare"), 280);
}
$("#viewer").addEventListener("pointerup", pointerEnd);
$("#viewer").addEventListener("pointercancel", pointerEnd);
$("#viewer").addEventListener("input", (e) => {
  const v = videoEl();
  if (e.target.id === "vseek" && v?.duration) v.currentTime = (e.target.value / 1000) * v.duration;
});
document.addEventListener("visibilitychange", () => { if (document.hidden) document.querySelectorAll("video").forEach((v) => v.pause()); });

const viewerActions = {
  media: (d) => { if (!d.key.includes("!")) signal("media", d.key); openViewer(d.key, d.i); },
  closeViewer,
  playPause: () => { const v = videoEl(); if (v.paused) v.play().catch(() => {}); else v.pause(); },
  speed: () => {
    const all = [1, 1.5, 2, 0.5];
    view.speed = all[(all.indexOf(view.speed) + 1) % all.length];
    videoEl().playbackRate = view.speed;
    $("#vspeed").textContent = `${String(view.speed).replace(".", ",")}×`;
  },
  rotate: () => { view.wide = !view.wide; Native.landscape(view.wide); },
  saveMedia: () => {
    const m = view.items[view.i];
    const end = m.type === "photo" ? (m.url.match(/\.(jpg|jpeg|png|webp|gif)(?=\?|$)/i)?.[1] || "jpg") : "mp4";
    Native.save(m.file || sized(m.url, "orig"), `${view.name}_${view.i + 1}.${end}`);
  },
};
