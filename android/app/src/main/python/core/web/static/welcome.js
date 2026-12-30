// Экраны первого запуска.
const BRAID = `<svg class="braid" viewBox="0 0 320 330" aria-hidden="true">
  <g class="${NET_IDS[0]}"><path pathLength="1" d="M70 0 C70 70 235 70 235 130 S152 185 152 235 V330"/></g>
  <g class="${NET_IDS[1]}"><path pathLength="1" d="M250 0 C250 70 85 70 85 130 S168 185 168 235 V330"/></g>
  <g class="${NET_IDS[0]}"><circle cx="76" cy="26" r="17" style="--d:.2s"/><circle cx="235" cy="130" r="17" style="--d:.65s"/><circle cx="152" cy="250" r="17" style="--d:1.15s"/></g>
  <g class="${NET_IDS[1]}"><circle cx="244" cy="26" r="17" style="--d:.3s"/><circle cx="85" cy="130" r="17" style="--d:.75s"/><circle cx="168" cy="300" r="17" style="--d:1.35s"/></g></svg>`;
const wchoice = (key, title, opts) => `<div><strong id="w-${key}">${title}</strong><div class="choice" role="group" aria-labelledby="w-${key}">${opts.map(([v, t]) =>
  `<button data-do="wchoose" data-key="${key}" data-value="${v}" aria-pressed="${prefs[key] === v}">${t}</button>`).join("")}</div></div>`;

const WELCOME = [
  () => `${BRAID}<h1>Ваши соцсети в одной ленте</h1><p>${NET_IDS.map((n) => esc(NETS[n].name)).join(" и ")} вместе: читайте и лайкайте, не переключаясь между приложениями.</p>`,
  () => `<h1>Приложение за вами не следит</h1><ul class="facts">
    <li><strong>Нет телеметрии</strong><small>Приложение не отправляет разработчику никаких данных.</small></li>
    <li><strong>Куки остаются на телефоне</strong><small>Вы входите на настоящих страницах сетей.</small></li>
    <li><strong>Защита в ссылках</strong><small>Встроенный браузер блокирует известную рекламу и трекеры.</small></li></ul>
    <p>Сами соцсети видят ваши действия в них, как и при обычном входе.</p>`,
  () => `<h1>Настройте под себя</h1>${wchoice("startTab", "Какую ленту открывать первой", [["subs", "Подписки"], ["me", "Для меня"]])}
    ${wchoice("theme", "Тема", [["light", "Светлая"], ["dark", "Тёмная"]])}${wchoice("size", "Размер текста", [["s", "Мелкий"], ["m", "Обычный"], ["l", "Крупный"]])}
    <p>Всё это можно изменить в настройках.</p>`,
  () => `<h1>Войдите в аккаунты</h1><p>Хватит и одного, остальные можно добавить потом. Доступ неофициальный, сеть может ограничить аккаунт, поэтому начните с запасного.</p>${NET_IDS.map((n) =>
    `<button class="wnet ${n}" data-do="login" data-net="${n}" aria-pressed="${!!state.on[n]}" ${state.on[n] ? "disabled" : ""}><span>${esc(NETS[n].name)}</span><span>${state.on[n] ? "Подключено" : "Войти"}</span></button>`).join("")}`,
];
let welcomeStep = 0;

function showWelcome(step, animate = true) {
  const w = $("#welcome"), last = step === WELCOME.length - 1, any = NET_IDS.some((n) => state.on[n]);
  welcomeStep = step;
  w.getAnimations().forEach((a) => a.cancel());
  w.hidden = false;
  setInert(true);
  w.innerHTML = `<div class="steps" role="img" aria-label="Шаг ${step + 1} из ${WELCOME.length}">${WELCOME.map((_, i) => `<span class="${i <= step ? "done" : ""}"></span>`).join("")}</div>
    <div class="wbody">${WELCOME[step]()}</div><div class="wfoot">${last
      ? `<button class="primary" data-do="wdone" ${any ? "" : "disabled"}>Открыть ленту</button><button class="plain" data-do="${any ? "wstep" : "wdone"}" data-n="${step - 1}">${any ? "Назад" : "Войти позже"}</button>`
      : `<button class="primary" data-do="wstep" data-n="${step + 1}">Далее</button><button class="plain" data-do="wstep" data-n="${step ? step - 1 : WELCOME.length - 1}">${step ? "Назад" : "Сразу ко входу"}</button>`}</div>`;
  if (!animate) return;
  w.querySelector(".primary:not(:disabled), .wnet")?.focus({ preventScroll: true });
  if (step) anim(w.querySelector(".wbody"), [{ transform: "translateX(40px)", opacity: 0 }, { transform: "none", opacity: 1 }], 300);
}
function hideWelcome() {
  const w = $("#welcome");
  setInert(false);
  const out = anim(w, [{ transform: "none" }, { transform: "translateY(-100%)" }], 380);
  if (out) out.onfinish = () => { w.hidden = true; }; else w.hidden = true;
}
