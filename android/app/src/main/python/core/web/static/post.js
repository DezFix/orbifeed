// Как выглядит пост. Любой текст из сетей проходит через esc().
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const initials = (n) => [...String(n || "?").trim()].slice(0, 1).join("").toUpperCase();
const short = (n) => (n < 1000 ? n : n < 1e6 ? `${(n / 1e3).toFixed(1).replace(".", ",")} тыс.` : `${(n / 1e6).toFixed(1).replace(".", ",")} млн`);
// Коротко, чтобы пять кнопок под постом помещались на узком экране
const tiny = (n) => { const [v, end] = n < 1000 ? [n, ""] : n < 1e6 ? [n / 1e3, "К"] : [n / 1e6, "М"]; return `${v < 10 && end ? (Math.floor(v * 10) / 10).toString().replace(".", ",") : Math.floor(v)}${end}`; };
function ago(ts) {
  const m = Math.max(0, Math.floor((Date.now() / 1000 - ts) / 60));
  if (m < 1) return "сейчас";
  if (m < 60) return `${m} мин`;
  if (m < 1440) return `${Math.floor(m / 60)} ч`;
  if (m < 10080) return `${Math.floor(m / 1440)} дн`;
  return new Date(ts * 1000).toLocaleDateString("ru", { day: "numeric", month: "short", year: m > 400000 ? "numeric" : undefined });
}

// Ссылки в тексте становятся кнопками, их открывает защищённый браузер.
// Имена с @ ведут на страницу человека, #слова в поиск.
const inline = (attrs, text) => `<button class="inline" ${attrs}>${esc(text)}</button>`;
// Имя в каждой сети выглядит по-своему: в Mastodon после него бывает сервер, в Bluesky есть дефисы и точки.
const marks = (name) => new RegExp(`(https?:\\/\\/[^\\s]+|(?<![\\w.@/])(?:${name})|(?<![\\p{L}\\p{N}&/])#[\\p{L}\\p{N}_]+)`, "u");
const MARKS = marks("@[\\w.]*\\w(?:[\\w.-]*\\w)?(?:@[\\w.-]*\\w)?"); // любое имя: переводчик его не трогает
const NET_MARKS = Object.fromEntries(NET_IDS.map((n) => [n, marks(NETS[n].names)]));
const textHtml = (t, net) => t ? `<p class="text">${t.split(NET_MARKS[net] || MARKS).map((part, i) => !(i % 2) ? esc(part)
  : part[0] === "@" ? inline(`data-do="person" data-id="${net}:${esc(part)}"`, part)
  : part[0] === "#" ? inline(`data-do="tag" data-text="${esc(part)}"`, part)
  : inline(`data-do="link" data-url="${esc(part)}"`, part.replace(/^https?:\/\/(www\.)?/, "").slice(0, 38))).join("")}</p>` : "";

// В ленте только превью, всё открывается в просмотре на весь экран (viewer.js)
function mediaHtml(p) {
  const media = p.media;
  if (!media?.length) return "";
  MEDIA.set(p.id, { media, name: `${p.net}_${p.user}` });
  const photos = media.filter((m) => m.type === "photo"), rest = photos.length - 4;
  const open = (m) => `data-do="media" data-key="${esc(p.id)}" data-i="${media.indexOf(m)}"`;
  const ratio = (m) => (m.w && m.h ? `style="aspect-ratio:${Math.min(1.91, Math.max(0.8, m.w / m.h))}"` : "");
  const grid = photos.length ? `<div class="photos n${Math.min(photos.length, 4)}" ${photos.length === 1 ? ratio(photos[0]) : ""}>${photos.slice(0, 4).map((m, i) =>
    `<button ${open(m)} aria-label="Открыть фото ${i + 1}: ${esc(m.alt || "без описания")}"><img src="${esc(m.thumb || (photos.length > 1 ? sized(m.url, "small") : m.url))}" alt="" loading="lazy" decoding="async">${i === 3 && rest > 0 ? `<span class="rest">+${rest}</span>` : ""}</button>`).join("")}</div>` : "";
  return grid + media.filter((m) => m.type !== "photo").map((m) => `<button class="clip" ${ratio(m)} ${open(m)} aria-label="${m.type === "gif" ? "Открыть гифку" : `Смотреть видео${m.sec ? `, ${clock(m.sec)}` : ""}`}">
    <video src="${esc(videoUrl(m.url))}" ${m.poster ? `poster="${esc(m.poster)}"` : ""} preload="${m.poster ? "none" : "metadata"}" playsinline muted loop data-kind="${m.type}" tabindex="-1"></video>
    <span class="play"></span><span class="tag">${m.type === "gif" ? "GIF" : m.sec ? clock(m.sec) : "Видео"}</span></button>`).join("");
}

function extrasHtml(p) {
  const l = p.link;
  const total = (p.poll || []).reduce((s, o) => s + o.count, 0);
  return (p.poll ? `<div class="poll">${p.poll.map((o, i) => {
    const pct = total ? Math.round((o.count / total) * 100) : 0;
    return `<div class="result" style="--pct:${pct}%"><span>${textLabel(`${p.id}!o${i}`, p.net, o.label, p.lang)}</span><span>${pct}%</span></div>`; }).join("")}</div>` : "") +
    (p.quote ? `<div class="quote" role="link" tabindex="0" data-do="open" data-id="${esc(p.quote.id)}" data-url="${esc(p.quote.url)}"><strong>${esc(p.quote.name)}</strong>${contentHtml({ net: p.net, ...p.quote })}</div>` : "") +
    (l && (l.title || l.image) ? `<button class="linkcard" data-do="link" data-url="${esc(l.url)}">${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy">` : ""}
      <span><strong>${textLabel(`${p.id}!l`, p.net, l.title, "") || esc(l.host)}</strong><small>${esc(l.host)}</small></span></button>` : "");
}

function actsHtml(p) {
  const b = (name, ic, label, n, on) => `<button data-do="${name}" data-id="${esc(p.id)}" class="${name}" aria-label="${label}${n === "" ? "" : ` ${n}`}"
    ${on === undefined ? "" : `aria-pressed="${!!on}"`}>${icon(ic)}${n === "" ? "" : `<span>${n}</span>`}</button>`;
  if (!can(p.net, "like")) return `<div class="acts few" data-acts="${esc(p.id)}">${b("save", "save", p.saved ? "Убрать из сохранённого" : "Сохранить", "", p.saved)}${b("more", "more", "Ещё", "")}</div>`;
  return `<div class="acts" data-acts="${esc(p.id)}">${b("open", "reply", "Комментарии", tiny(p.replies))}
    ${b("like", "like", "Нравится", prefs.counts ? tiny(p.likes) : "", p.liked)}
    ${can(p.net, "repost") ? b("repost", "repost", "Репост", prefs.counts ? tiny(p.reposts) : "", p.reposted) : ""}
    ${b("save", "save", p.saved ? "Убрать из сохранённого" : "Сохранить", "", p.saved)}
    ${b("more", "more", "Ещё", "")}</div>`;
}

const avatarHtml = (p) => `<span class="ava" aria-hidden="true">${esc(initials(p.name))}${p.avatar ? `<img src="${esc(p.avatar)}" alt="" loading="lazy">` : ""}</span>`;

const nameHtml = (p) => `<button class="name" data-do="person" data-id="${esc(personId(p))}"><strong>${esc(p.name)}</strong></button>`;

// Автор или сеть предупредили о содержимом: показываем по нажатию
const unveiled = new Set();
function veilHtml(p, inner) {
  if (!p.veil || !inner || unveiled.has(p.id)) return inner;
  return `<div class="veiled closed" data-veil="${esc(p.id)}"><button class="veil" data-do="unveil" data-id="${esc(p.id)}"><span>${esc(p.veil)}</span><strong>Показать</strong></button><div class="under">${inner}</div></div>`;
}
const contentHtml = (p) => {
  const text = textBlock(p.id, p.net, p.text, p.lang), rest = mediaHtml(p) + extrasHtml(p);
  return p.veil_all ? veilHtml(p, text + rest) : text + veilHtml(p, rest);
};

function postHtml(p, why = "") {
  return `<article class="post ${p.net}" data-post="${esc(p.id)}"><div class="rail"><button data-do="person" data-id="${esc(personId(p))}" aria-label="Страница: ${esc(p.name)}">${avatarHtml(p)}</button></div>
    <div class="body">${p.by ? `<p class="meta">Репост: ${esc(p.by)}</p>` : ""}${p.reply_to ? `<p class="meta">Ответ для ${inline(`data-do="person" data-id="${p.net}:@${esc(p.reply_to)}"`, `@${p.reply_to}`)}</p>` : ""}${why ? `<p class="meta">${esc(why)}</p>` : ""}
      <div class="by">${nameHtml(p)}<span class="net">${esc(NETS[p.net].name)}</span><span class="time">${ago(p.ts)}</span></div>
      ${contentHtml(p)}${actsHtml(p)}</div></article>`;
}
