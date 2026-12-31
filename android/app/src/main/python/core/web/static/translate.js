// Перевод на самом телефоне. Тексты никуда не отправляются, языковые файлы скачиваются один раз.
// Переводим на язык телефона или на выбранный в настройках. SOURCE: языки, у которых в файлах Mozilla общий переводчик
const PHONE_LANG = navigator.language.slice(0, 2);
let TARGET = prefs.lang || PHONE_LANG;
const SOURCE = { hr: "hbs", sr: "hbs", bs: "hbs", nn: "nb", no: "nb" };
const OLD_CODES = { in: "id", iw: "he" }; // так языки до сих пор называет X
const langName = (code) => { try { return new Intl.DisplayNames(["ru"], { type: "language" }).of(code); } catch { return code; } };
const TEXTS = new Map(); // id поста или цитаты -> { net, text, lang }
const tr = { engine: null, have: null, done: new Map(), shown: new Set(), failed: new Set(), chain: Promise.resolve(),
  queue: new Set(), working: false, ask: new Set(), getting: new Map(), none: new Set() };

function guessLang(text) {
  const plain = text.replace(/https?:\/\/\S+|[@#][\w.]+/g, " ").trim();
  if ((plain.match(/\p{L}/gu) || []).length < 3) return "none";
  const found = String(Native.language(plain) || "").slice(0, 2);
  if (/^[a-z]{2}$/.test(found) && found !== "un") return found;
  if (/[іїєґ]/i.test(plain)) return "uk";
  for (const [re, code] of [[/[а-яё]/i, "ru"], [/[\u3040-\u30ff]/, "ja"], [/[\uac00-\ud7af]/, "ko"], [/[\u4e00-\u9fff]/, "zh"], [/[\u0600-\u06ff]/, "ar"]]) if (re.test(plain)) return code;
  // Телефон не определил язык: ищем частые короткие слова
  const words = plain.toLowerCase().split(/[^\p{L}']+/u);
  const score = ([, list]) => words.filter((w) => list.includes(w)).length;
  const best = Object.entries(COMMON).map(([code, list]) => [code, list.split(" ")]).sort((a, b) => score(b) - score(a))[0];
  return score(best) ? best[0] : "en";
}
const COMMON = { en: "the and is of to in that it you for with this are was", es: "el los que de y en una por con para es como pero más está", pt: "o os que não uma em para com é você mais isso do da",
  fr: "le les des est et une pas que dans pour je vous sur avec", de: "der die das und ist nicht ich ein eine mit für auf wir auch", it: "il che di non è una per sono con gli questo della anche",
  pl: "nie to się jest na że do co jak ale tak czy", tr: "bir ve bu için çok ne daha ama gibi değil var", nl: "de het een en van ik niet dat is op zijn voor", id: "yang dan di ini itu dengan untuk tidak ada saya",
  vi: "và là của không có một cho người này được", cs: "je se na že to jsem ale jako není pro", sv: "och är att det som en inte jag på för", ro: "și este nu în cu pe care mai sunt" };
const isForeign = (t) => !!t.text && t.lang !== "none" && t.lang !== TARGET;
// Переводим сами: всё чужое, кроме языков, которые человек попросил не трогать
const isAuto = (t) => prefs.translateAll && isForeign(t) && !prefs.keepLangs.includes(t.lang);
const pairsFor = (from, to) => ((from) => (from === "en" || to === "en" ? [`${from}-${to}`] : [`${from}-en`, `en-${to}`]))(SOURCE[from] || from);

function textBlock(id, net, text, lang) {
  return text ? `<div class="tx" data-tx="${esc(noteText(id, net, text, lang))}">${textInner(id)}</div>` : "";
}
// Короткая подпись без кнопок: заголовок ссылки, вариант опроса
function textLabel(id, net, text, lang) {
  return text ? `<span class="tx" data-tx="${esc(noteText(id, net, text, lang, true))}">${textInner(id)}</span>` : "";
}
function noteText(id, net, text, lang, plain = false) {
  const old = TEXTS.get(id);
  if (!old || old.text !== text) { TEXTS.set(id, { net, text, plain, lang: OLD_CODES[lang] || lang || guessLang(text) }); tr.done.delete(id); tr.failed.delete(id); }
  return id;
}
// shown: в ручном режиме это посты, где попросили перевод, в автоматическом — где попросили оригинал
const isTranslated = (id, t) => tr.done.has(id) && tr.shown.has(id) !== isAuto(t);
function textInner(id) {
  const t = TEXTS.get(id), on = isTranslated(id, t);
  if (t.plain) return esc(on ? tr.done.get(id) : t.text);
  const button = (text) => `<button class="translate" data-do="translate" data-id="${esc(id)}">${text}</button>`;
  if (on) return textHtml(tr.done.get(id), t.net) + button(isAuto(t) ? "Оригинал" : "Показать оригинал");
  return textHtml(t.text, t.net) + (!isForeign(t) || (prefs.translateAll && !tr.done.has(id)) ? "" : button(`Перевести (${esc(langName(t.lang))})`));
}
const redrawText = (id) => document.querySelectorAll(`[data-tx="${CSS.escape(id)}"]`).forEach((el) => { el.innerHTML = textInner(id); });

async function haveLangs(fresh = false) {
  if (!tr.have || fresh) tr.have = (await api("langs")).ready;
  return tr.have;
}
async function engine() {
  if (tr.engine) return tr.engine;
  const { LatencyOptimisedTranslator, TranslatorBacking } = await import("/static/translate/translator.js");
  const have = await haveLangs();
  class Local extends TranslatorBacking {
    async loadModelRegistery() { return Object.keys(have).map((p) => ({ from: p.split("-")[0], to: p.split("-")[1], files: {} })); }
    async loadTranslationModel({ from, to }) {
      const get = async (part) => (await fetch(`/api/langs/${from}-${to}/${part}`)).arrayBuffer();
      const parts = have[`${from}-${to}`];
      const vocabs = await Promise.all((parts.includes("vocab") ? ["vocab"] : ["srcvocab", "trgvocab"]).map(get));
      return { model: await get("model"), shortlist: await get("lex"), vocabs, qualityModel: null, config: {} };
    }
  }
  const options = {};
  tr.engine = new LatencyOptimisedTranslator(options, new Local(options));
  return tr.engine;
}
function changeLang() {
  TARGET = prefs.lang || PHONE_LANG;
  for (const s of [tr.done, tr.shown, tr.failed, tr.none, tr.ask, tr.queue]) s.clear();
  document.querySelectorAll("[data-tx]").forEach((el) => { el.innerHTML = textInner(el.dataset.tx); });
}
function resetEngine() { tr.engine?.delete?.(); tr.engine = null; tr.have = null; }

// Ссылки, @имена и #слова переводчик портит, поэтому возвращаем на их места исходные. null: каких-то не хватает.
function keepMarks(text, done) {
  const find = (t) => t.split(MARKS).filter((_, i) => i % 2);
  const left = find(text), got = find(done);
  if (left.length !== got.length) return null;
  const same = got.map((m) => (left.includes(m) ? left.splice(left.indexOf(m), 1)[0] : null));
  for (const [i, m] of got.entries()) if (same[i] === null) {
    const at = left.findIndex((x) => x[0] === m[0]);
    if (at < 0) return null;
    same[i] = left.splice(at, 1)[0];
  }
  return done.split(MARKS).map((part, i) => (i % 2 ? same[(i - 1) / 2] : part)).join("");
}

// Переводчик работает по одному тексту: новый запрос отменил бы предыдущий, поэтому выстраиваем очередь.
// Готовые переводы хранятся на телефоне: один и тот же пост второй раз не переводим.
async function translateText(text, from, to = TARGET) {
  const known = await api("texts", { from, to, text });
  if (known.done !== null) return known.done;
  const done = await translateNow(text, from, to);
  api("texts", { from, to, text, done }).catch(() => {});
  return done;
}
function translateNow(text, from, to) {
  clearTimeout(tr.idle);
  const run = async (part) => (await (await engine()).translate({ from: SOURCE[from] || from, to, text: part, html: false })).target.text;
  const job = tr.chain.then(async () => {
    const whole = keepMarks(text, await run(text));
    if (whole !== null) return whole;
    // Переводчик потерял ссылку, @имя или #слово: переводим куски между ними
    let out = "";
    for (const [i, part] of text.split(MARKS).entries()) {
      const [, before, words, after] = part.match(/^(\s*)([^]*?)(\s*)$/);
      out += i % 2 || !/\p{L}/u.test(words) ? part : before + await run(words) + after;
    }
    return out;
  });
  tr.chain = job.catch(() => {});
  // Переводчик держит в памяти сотни мегабайт: без дела отпускаем его
  tr.chain.then(() => { clearTimeout(tr.idle); tr.idle = setTimeout(() => { tr.chain = tr.chain.then(resetEngine); }, 3 * 60e3); });
  return job;
}
async function showTranslation(id) {
  const t = TEXTS.get(id), to = TARGET;
  try {
    const done = tr.done.get(id) ?? await translateText(t.text, t.lang);
    if (to !== TARGET) return;
    tr.done.set(id, done);
    if (!isAuto(t)) tr.shown.add(id);
    redrawText(id);
  } catch { toast("Не получилось перевести этот текст"); }
}
async function translateId(id) {
  const t = TEXTS.get(id);
  if (tr.done.has(id)) { if (!tr.shown.delete(id)) tr.shown.add(id); return redrawText(id); }
  const have = await haveLangs();
  const missing = pairsFor(t.lang, TARGET).filter((p) => !have[p]);
  if (!missing.length) return showTranslation(id);
  openSheet(sheetHead("Перевод на телефоне") + `<p>Нужно один раз скачать язык «${esc(langName(t.lang))}»: около ${missing.length * 25} МБ. После этого перевод работает без интернета, и тексты никуда не отправляются.</p>
    <p class="note" id="langstate" role="status">Файлы Mozilla, те же, что в Firefox.</p><button class="primary wide" data-do="getLang" data-id="${esc(id)}" data-pairs="${missing.join(",")}">Скачать</button>`);
}
// Скачивает языковые файлы и ждёт их. Возвращает пустую строку или причину неудачи.
async function getPairs(pairs, progress) {
  for (const pair of pairs) await api("langs", { pair });
  for (;;) {
    const s = await api("langs");
    const bad = pairs.find((p) => s.errors[p]);
    if (bad) return s.errors[bad];
    if (pairs.every((p) => s.ready[p])) break;
    progress(Math.round(pairs.reduce((sum, p) => sum + (s.ready[p] ? 100 : s.busy[p] || 0), 0) / pairs.length));
    await new Promise((r) => setTimeout(r, 500));
  }
  await (tr.chain = tr.chain.then(resetEngine)); // переводчик узнаёт о новом языке, когда закончит текущий текст
  return "";
}
async function downloadLang(id, pairs) {
  const say = (text) => { const el = $("#langstate"); if (el) el.textContent = text; };
  const button = $("#sheet [data-do=getLang]");
  if (button) button.disabled = true;
  const error = await getPairs(pairs, (n) => say(`Скачиваем: ${n}%`)).catch(() => "offline");
  if (error) {
    say(error === "LookupError" ? "Для этой пары языков перевода пока нет." : "Не скачалось. Проверьте интернет и попробуйте ещё раз.");
    if (button) button.disabled = false;
    return;
  }
  if ($("#langstate")) closeSheet();
  await showTranslation(id);
  watchTexts(true);
}

// ---------- Лента на своём языке ----------
// Новый язык скачиваем сами по Wi-Fi. Через мобильный интернет сначала спрашиваем.
async function fetchLang(lang, agreed = false) {
  if (tr.getting.has(lang) || tr.none.has(lang) || (tr.ask.has(lang) && !agreed)) return;
  if (!agreed && !prefs.langsAny && navigator.connection?.type === "cellular") { tr.ask.add(lang); return drawLangs(); }
  tr.getting.set(lang, 0);
  drawLangs();
  const have = await haveLangs();
  const error = await getPairs(pairsFor(lang, TARGET).filter((p) => !have[p]), (n) => { tr.getting.set(lang, n); drawLangs(); }).catch(() => "offline");
  tr.getting.delete(lang);
  if (error) { tr.none.add(lang); if (error !== "LookupError") setTimeout(() => { tr.none.delete(lang); watchTexts(true); }, 60e3); }
  drawLangs();
  watchTexts(true);
}
function langHtml() {
  const names = (list) => list.map((l) => esc(langName(l))).join(", ");
  if (tr.getting.size) return `<p class="alert calm" role="status">Скачиваем языки: ${Math.round([...tr.getting.values()].reduce((a, b) => a + b, 0) / tr.getting.size)}%</p>`;
  return tr.ask.size ? `<button class="alert" data-do="getLangs">Скачать перевод через мобильный интернет: ${names([...tr.ask])}. До ${[...tr.ask].reduce((n, l) => n + pairsFor(l, TARGET).length * 25, 0)} МБ</button>` : "";
}
const drawLangs = () => { const el = $("#langbar"); if (el) { el.innerHTML = langHtml(); $("#alerts").html = ""; } };
// Настройка: какие из встреченных языков показывать как есть
function keepHtml() {
  const met = [...new Set([...prefs.keepLangs, ...[...TEXTS.values()].filter(isForeign).map((t) => t.lang)])].sort();
  return !prefs.translateAll || !met.length ? "" : `<h2 class="sub">Какие языки переводить</h2><div class="card">` + met.map((l) =>
    `<label class="setting"><span><strong>${esc(langName(l))}</strong></span><input type="checkbox" role="switch" data-do="keepLang" data-lang="${esc(l)}" ${prefs.keepLangs.includes(l) ? "" : "checked"}></label>`).join("") + "</div>";
}
async function wantText(id) {
  const t = TEXTS.get(id);
  if (!t || !isAuto(t) || tr.done.has(id) || tr.failed.has(id)) return;
  const have = await haveLangs();
  if (!pairsFor(t.lang, TARGET).every((p) => have[p])) return fetchLang(t.lang);
  tr.queue.add(id);
  if (tr.working) return;
  tr.working = true;
  while (tr.queue.size) {
    // Приложение свёрнуто: переводить некому, батарею бережём
    while (document.hidden) await new Promise((r) => document.addEventListener("visibilitychange", r, { once: true }));
    // Пока лента летит, не переводим: до большинства постов дело не дойдёт
    while (Date.now() - scrolledAt < 200) await new Promise((r) => setTimeout(r, 100));
    if (!tr.queue.size) break;
    // Сначала то, что ближе к глазам
    const far = (x) => { const b = document.querySelector(`#screen [data-tx="${CSS.escape(x)}"]`)?.getBoundingClientRect(); return b ? Math.abs(b.top - innerHeight / 3) : 1e9; }, to = TARGET;
    const next = [...tr.queue].map((x) => [far(x), x]).sort((a, b) => a[0] - b[0])[0][1], text = TEXTS.get(next);
    tr.queue.delete(next);
    try {
      const done = await translateText(text.text, text.lang);
      if (TEXTS.get(next) === text && to === TARGET) { tr.done.set(next, done); redrawText(next); }
    } catch { tr.failed.add(next); }
  }
  tr.working = false;
}
// Переводим заранее, примерно за пол-экрана до поста, чтобы при листании он был уже готов
// again — проверить и те тексты, за которыми уже следим: появился новый язык
let textWatcher, watched = new WeakSet();
function watchTexts(again = false) {
  if (!prefs.translateAll) return;
  textWatcher ||= new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
    if (isIntersecting) wantText(target.dataset.tx); else tr.queue.delete(target.dataset.tx);
  }), { root: $("#screen"), rootMargin: "450px 0px" });
  document.querySelectorAll("#screen .tx").forEach((el) => {
    if (watched.has(el)) { if (!again) return; textWatcher.unobserve(el); }
    watched.add(el);
    textWatcher.observe(el);
  });
}
