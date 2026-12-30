// Как выглядит пост. Любой текст из сетей проходит через esc().
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const initials = (n) => [...String(n || "?").trim()].slice(0, 1).join("").toUpperCase();
const short = (n) => (n < 1000 ? n : n < 1e6 ? `${(n / 1e3).toFixed(1).replace(".", ",")} тыс.` : `${(n / 1e6).toFixed(1).replace(".", ",")} млн`);
function ago(ts) {
  const m = Math.max(0, Math.floor((Date.now() / 1000 - ts) / 60));
  if (m < 1) return "сейчас";
  if (m < 60) return `${m} мин`;
  if (m < 1440) return `${Math.floor(m / 60)} ч`;
  if (m < 10080) return `${Math.floor(m / 1440)} дн`;
  return new Date(ts * 1000).toLocaleDateString("ru", { day: "numeric", month: "short", year: m > 400000 ? "numeric" : undefined });
}

// Ссылки в тексте становятся кнопками, их открывает защищённый браузер.
const textHtml = (t) => t ? `<p class="text">${t.split(/(https?:\/\/[^\s]+)/).map((part, i) => i % 2
  ? `<button class="inline" data-do="link" data-url="${esc(part)}">${esc(part.replace(/^https?:\/\/(www\.)?/, "").slice(0, 38))}</button>` : esc(part)).join("")}</p>` : "";

function mediaHtml(media) {
  if (!media?.length) return "";
  const photos = media.filter((m) => m.type === "photo");
  const ratio = (m) => (m.w && m.h ? `style="aspect-ratio:${Math.min(1.91, Math.max(0.8, m.w / m.h))}"` : "");
  const grid = photos.length ? `<div class="photos n${Math.min(photos.length, 4)}" ${photos.length === 1 ? ratio(photos[0]) : ""}>${photos.map((m, i) =>
    `<button data-do="photo" data-url="${esc(m.url)}" data-alt="${esc(m.alt)}" aria-label="Открыть фото ${i + 1}: ${esc(m.alt || "без описания")}"><img src="${esc(m.url)}" alt="" loading="lazy"></button>`).join("")}</div>` : "";
  return grid + media.filter((m) => m.type !== "photo").map((m) => `<div class="clip" ${ratio(m)}><video src="${esc(m.url)}" ${m.poster ? `poster="${esc(m.poster)}"` : ""}
    preload="none" playsinline controls aria-label="${m.type === "gif" ? "Гифка" : "Видео"}" data-kind="${m.type}" ${m.type === "gif" ? "loop muted" : ""}></video></div>`).join("");
}

function extrasHtml(p) {
  const l = p.link;
  const total = (p.poll || []).reduce((s, o) => s + o.count, 0);
  return (p.poll ? `<div class="poll">${p.poll.map((o) => {
    const pct = total ? Math.round((o.count / total) * 100) : 0;
    return `<div class="result" style="--pct:${pct}%"><span>${esc(o.label)}</span><span>${pct}%</span></div>`; }).join("")}</div>` : "") +
    (p.quote ? `<div class="quote"><strong>${esc(p.quote.name)}</strong>${textHtml(p.quote.text)}${mediaHtml(p.quote.media)}</div>` : "") +
    (l && (l.title || l.image) ? `<button class="linkcard" data-do="link" data-url="${esc(l.url)}">${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy">` : ""}
      <span><strong>${esc(l.title || l.host)}</strong><small>${esc(l.host)}</small></span></button>` : "");
}

function actsHtml(p) {
  const b = (name, ic, label, n, on) => `<button data-do="${name}" data-id="${esc(p.id)}" class="${name}" aria-label="${label}${n === "" ? "" : ` ${n}`}"
    ${on === undefined ? "" : `aria-pressed="${!!on}"`}>${icon(ic)}${n === "" ? "" : `<span>${n}</span>`}</button>`;
  return `<div class="acts" data-acts="${esc(p.id)}">${b("open", "reply", "Комментарии", short(p.replies))}
    ${b("like", "like", "Нравится", prefs.counts ? short(p.likes) : "", p.liked)}
    ${b("save", "save", p.saved ? "Убрать из сохранённого" : "Сохранить", "", p.saved)}
    ${b("original", "out", `Открыть в ${esc(NETS[p.net].name)}`, "")}</div>`;
}

const avatarHtml = (p) => `<span class="ava" aria-hidden="true">${esc(initials(p.name))}${p.avatar ? `<img src="${esc(p.avatar)}" alt="" loading="lazy">` : ""}</span>`;

function postHtml(p, why = "") {
  return `<article class="post ${p.net}" data-post="${esc(p.id)}"><div class="rail">${avatarHtml(p)}</div>
    <div class="body">${p.by ? `<p class="meta">Репост: ${esc(p.by)}</p>` : ""}${why ? `<p class="meta">${esc(why)}</p>` : ""}
      <div class="by"><strong>${esc(p.name)}</strong><span class="net">${esc(NETS[p.net].name)}</span><span class="time">${ago(p.ts)}</span></div>
      ${textHtml(p.text)}${mediaHtml(p.media)}${extrasHtml(p)}${actsHtml(p)}</div></article>`;
}
