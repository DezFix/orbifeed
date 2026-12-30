// Перевод на самом телефоне. Тексты никуда не отправляются, языковые файлы скачиваются один раз.
// Переводим на язык телефона. SOURCE: языки, у которых в файлах Mozilla общий переводчик
const TARGET = navigator.language.slice(0, 2);
const SOURCE = { hr: "hbs", sr: "hbs", bs: "hbs", nn: "nb", no: "nb" };
const OLD_CODES = { in: "id", iw: "he" }; // так языки до сих пор называет X
const langName = (code) => { try { return new Intl.DisplayNames(["ru"], { type: "language" }).of(code); } catch { return code; } };
const TEXTS = new Map(); // id поста или цитаты -> { net, text, lang }
const tr = { engine: null, have: null, done: new Map(), shown: new Set(), tried: new Set(), chain: Promise.resolve(), job: 0 };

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
const pairsFor = (from, to) => ((from) => (from === "en" || to === "en" ? [`${from}-${to}`] : [`${from}-en`, `en-${to}`]))(SOURCE[from] || from);

function textBlock(id, net, text, lang) {
  if (!text) return "";
  const old = TEXTS.get(id);
  if (!old || old.text !== text) { TEXTS.set(id, { net, text, lang: OLD_CODES[lang] || lang || guessLang(text) }); tr.done.delete(id); }
  return `<div class="tx" data-tx="${esc(id)}">${textInner(id)}</div>`;
}
function textInner(id) {
  const t = TEXTS.get(id);
  if (tr.shown.has(id) && tr.done.has(id)) return textHtml(tr.done.get(id), t.net) + `<button class="translate" data-do="translate" data-id="${esc(id)}">Показать оригинал</button>`;
  return textHtml(t.text, t.net) + (isForeign(t) ? `<button class="translate" data-do="translate" data-id="${esc(id)}">Перевести (${esc(langName(t.lang))})</button>` : "");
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
  for (const s of [tr.done, tr.shown, tr.tried]) s.clear();
  document.querySelectorAll("[data-tx]").forEach((el) => { el.innerHTML = textInner(el.dataset.tx); });
}
function resetEngine() { tr.engine?.delete?.(); tr.engine = null; tr.have = null; }

// Переводчик работает по одному тексту: новый запрос отменил бы предыдущий, поэтому выстраиваем очередь.
function translateText(text, from, to = TARGET) {
  const job = tr.chain.then(async () => (await (await engine()).translate({ from: SOURCE[from] || from, to, text, html: false })).target.text);
  tr.chain = job.catch(() => {});
  return job;
}
async function showTranslation(id) {
  const t = TEXTS.get(id);
  try {
    if (!tr.done.has(id)) tr.done.set(id, await translateText(t.text, t.lang));
    tr.shown.add(id);
    redrawText(id);
  } catch { toast("Не получилось перевести этот текст"); }
}
async function translateId(id) {
  if (tr.shown.has(id)) { tr.shown.delete(id); return redrawText(id); }
  const t = TEXTS.get(id), have = await haveLangs();
  const missing = pairsFor(t.lang, TARGET).filter((p) => !have[p]);
  if (!missing.length) return showTranslation(id);
  openSheet(sheetHead("Перевод на телефоне") + `<p>Нужно один раз скачать язык «${esc(langName(t.lang))}»: около ${missing.length * 25} МБ. После этого перевод работает без интернета, и тексты никуда не отправляются.</p>
    <p class="note" id="langstate" role="status">Файлы Mozilla, те же, что в Firefox.</p><button class="primary wide" data-do="getLang" data-id="${esc(id)}" data-pairs="${missing.join(",")}">Скачать</button>`);
}
async function downloadLang(id, pairs) {
  const say = (text) => { const el = $("#langstate"); if (el) el.textContent = text; };
  const button = $("#sheet [data-do=getLang]");
  if (button) button.disabled = true;
  for (const pair of pairs) await api("langs", { pair });
  for (;;) {
    const s = await api("langs");
    const bad = pairs.find((p) => s.errors[p]);
    if (bad) {
      say(s.errors[bad] === "LookupError" ? "Для этой пары языков перевода пока нет." : "Не скачалось. Проверьте интернет и попробуйте ещё раз.");
      if (button) button.disabled = false;
      return;
    }
    if (pairs.every((p) => s.ready[p])) break;
    say(`Скачиваем: ${Math.round(pairs.reduce((sum, p) => sum + (s.ready[p] ? 100 : s.busy[p] || 0), 0) / pairs.length)}%`);
    await new Promise((r) => setTimeout(r, 500));
  }
  resetEngine();
  if ($("#langstate")) closeSheet();
  await showTranslation(id);
  watchTexts();
}

// «Переводить сразу»: переводим только то, что попало на экран, и только скачанные языки
const textWatcher = new IntersectionObserver((entries) => entries.forEach(async ({ target, isIntersecting }) => {
  const id = target.dataset.tx, t = TEXTS.get(id);
  if (!isIntersecting || !prefs.autoTranslate || !t || !isForeign(t) || tr.tried.has(id)) return;
  const have = await haveLangs();
  if (!pairsFor(t.lang, TARGET).every((p) => have[p])) return;
  tr.tried.add(id);
  showTranslation(id);
}), { rootMargin: "200px" });
function watchTexts() { if (prefs.autoTranslate) document.querySelectorAll("#screen .tx").forEach((el) => { textWatcher.unobserve(el); textWatcher.observe(el); }); }
