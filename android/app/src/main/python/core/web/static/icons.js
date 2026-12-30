const ICONS = {
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", bell: "M6 17V11a6 6 0 0 1 12 0v6l2 1H4z M10 21h4", plus: "M12 5v14M5 12h14",
  save: "M6 4h12v16l-6-4-6 4z", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  like: "M12 20C5 15 3 12 3 8.800A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.800C21 12 19 15 12 20z",
  reply: "M4 5h16v11h-9l-5 4v-4H4z", back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", close: "M6 6l12 12M18 6 6 18",
  shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z", refresh: "M19 8a8 8 0 1 0 1 6M20 4v5h-5", out: "M13 5h6v6M19 5l-9 9M17 14v5H5V7h5",
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
