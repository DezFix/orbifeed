// Работает на странице соцсети до её собственных скриптов. Копирует ответы с постами в приложение, сам запросов не делает.
(() => {
  if (window.top !== window || window.__feed) return;
  window.__feed = true;
  const WANT = new RegExp(__CAPTURE__), MARKERS = __MARKER__, EXACT = __EXACT__, STOPS = __STOPS__;
  // Сеть отказала самому аккаунту: в ответе есть errors с известным кодом
  // или само название отказа, если запрос не удался
  const stopOf = (status, body) => {
    const word = status >= 400 && body && Object.keys(STOPS).find((k) => isNaN(k) && body.includes(`"${k}"`));
    return word ? STOPS[word] : codeOf(body);
  };
  const codeOf = (body) => !!body && body.includes('"errors"') && [...body.matchAll(/"code":\s*(\d+)/g)].map((m) => STOPS[m[1]]).find(Boolean) || "";
  const send = (url, status, body) => {
    const useful = !!body && MARKERS.some((m) => body.includes(m)), stop = useful ? "" : stopOf(status, body);
    // Без постов сообщаем только сам факт ответа: пустая лента и ошибка — тоже результат
    if (useful || (url !== "embedded" && (EXACT || stop || status >= 400))) feedBridge.postMessage(JSON.stringify({ url, status, stop, page: location.href }) + "\n" + (useful ? body : ""));
  };
  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    const answer = await realFetch.apply(this, args);
    try {
      const url = answer.url || String(args[0]?.url || args[0]);
      if (WANT.test(url)) answer.clone().text().then((t) => send(url, answer.status, t), () => {});
    } catch { /* странице мешать нельзя */ }
    return answer;
  };
  const realOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (WANT.test(String(url))) this.addEventListener("load", () => {
      try { send(String(url), this.status, this.responseType === "json" ? JSON.stringify(this.response) : this.responseText); } catch { /* двоичный ответ */ }
    });
    return realOpen.call(this, method, url, ...rest);
  };
  // Страницу никто не видит: её анимации только тратят батарею. События об их конце страница получает как обычно
  try {
    const still = new CSSStyleSheet();
    still.replaceSync("*, *::before, *::after { animation-duration: 1ms !important; animation-iteration-count: 1 !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
  } catch { /* старый WebView */ }
  // Первые посты иногда лежат прямо в коде страницы
  addEventListener("DOMContentLoaded", () => document.querySelectorAll('script[type="application/json"]').forEach((s) => send("embedded", 200, s.textContent)));
})();
