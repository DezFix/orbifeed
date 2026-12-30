// Рисованные заглушки вместо настоящих фото, видео и гифок, плюс иконки.
const svg = (body) => `<svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${body}</svg>`;
const wave = (y, color, cls) =>
  `<path class="${cls}" fill="${color}" d="M-80 ${y} q20 -14 40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 V210 H-80Z"/>`;
const SCENES = {
  coast: svg(`<rect width="320" height="200" fill="#f3c98b"/><circle cx="232" cy="78" r="26" fill="#fff1cf"/>
    ${wave(98, "#5d9fb4", "w1")}${wave(126, "#37788f", "w2")}${wave(156, "#1e5168", "w1")}`),
  bread: svg(`<rect width="320" height="200" fill="#46606b"/><rect y="140" width="320" height="60" fill="#c9a77c"/>
    <ellipse cx="160" cy="124" rx="98" ry="52" fill="#a8642c"/><ellipse cx="160" cy="115" rx="92" ry="44" fill="#cf8b45"/>
    <path d="M100 112 q24 -26 40 -28 M138 122 q26 -34 46 -36 M182 126 q22 -26 40 -26" stroke="#f3dcb4" stroke-width="8" fill="none" stroke-linecap="round"/>`),
  jar: svg(`<rect width="320" height="200" fill="#d7e2dc"/><rect y="162" width="320" height="38" fill="#8aa197"/>
    <rect x="112" y="46" width="96" height="124" rx="14" fill="#f7fbfa"/><path d="M112 96 h96 v60 a14 14 0 0 1 -14 14 h-68 a14 14 0 0 1 -14 -14z" fill="#e6cf9f"/>
    <rect x="106" y="34" width="108" height="18" rx="5" fill="#b8246a"/><circle cx="138" cy="122" r="6" fill="#f7ecd2"/><circle cx="172" cy="140" r="8" fill="#f7ecd2"/><circle cx="184" cy="112" r="4" fill="#f7ecd2"/>`),
  goat: svg(`<rect width="320" height="200" fill="#a9d0dc"/><path d="M0 150 q90 -50 180 -8 t140 -10 V200 H0Z" fill="#6d9a5b"/>
    <g class="goat"><path d="M132 62 q-24 -34 -38 -22 M188 62 q24 -34 38 -22" stroke="#7a6a58" stroke-width="9" fill="none" stroke-linecap="round"/>
    <ellipse cx="112" cy="84" rx="22" ry="9" fill="#e4ddd2"/><ellipse cx="208" cy="84" rx="22" ry="9" fill="#e4ddd2"/>
    <path d="M124 66 q36 -22 72 0 l-10 76 q-26 24 -52 0z" fill="#fbf8f3"/><circle cx="144" cy="92" r="6" fill="#2b2b2b"/><circle cx="176" cy="92" r="6" fill="#2b2b2b"/>
    <path d="M150 134 q10 8 20 0" stroke="#7a6a58" stroke-width="4" fill="none"/><path d="M150 152 l10 28 l10 -28z" fill="#e4ddd2"/></g>`),
  tram: svg(`<rect width="320" height="200" fill="#cfdde6"/><path d="M0 60h54v90H0z M66 34h60v116H66z M206 48h48v102h-48z M264 24h56v126h-56z" fill="#a9bdca"/>
    <rect y="150" width="320" height="50" fill="#6b7c88"/><path d="M0 172h320" stroke="#dbe5eb" stroke-width="3"/>
    <rect x="70" y="84" width="180" height="78" rx="12" fill="#c8372d"/><path d="M84 98h34v28H84z M126 98h34v28h-34z M168 98h34v28h-34z M210 98h28v28h-28z" fill="#eaf4f8"/>
    <circle cx="112" cy="164" r="10" fill="#26323a"/><circle cx="208" cy="164" r="10" fill="#26323a"/>`),
};
const ICONS = {
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", bell: "M6 17V11a6 6 0 0 1 12 0v6l2 1H4z M10 21h4", plus: "M12 5v14M5 12h14",
  save: "M6 4h12v16l-6-4-6 4z", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  like: "M12 20C5 15 3 12 3 8.800A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.800C21 12 19 15 12 20z",
  reply: "M4 5h16v11h-9l-5 4v-4H4z", repost: "M7 7h10v7M17 14l-3-3M17 14l3-3M17 17H7v-7M7 10l-3 3M7 10l3 3",
  back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z", close: "M6 6l12 12M18 6 6 18",
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
