const ICONS = {
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", bell: "M6 17V11a6 6 0 0 1 12 0v6l2 1H4z M10 21h4", plus: "M12 5v14M5 12h14",
  save: "M6 4h12v16l-6-4-6 4z", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  like: "M12 20C5 15 3 12 3 8.800A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.800C21 12 19 15 12 20z",
  reply: "M4 5h16v11h-9l-5 4v-4H4z", back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", close: "M6 6l12 12M18 6 6 18",
  shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z", refresh: "M19 8a8 8 0 1 0 1 6M20 4v5h-5", search: "M4 10.500a6.500 6.500 0 1 0 13 0 6.500 6.500 0 1 0-13 0M15.500 15.500 20 20", person: "M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 20c1-4 4-5.500 8-5.500s7 1.500 8 5.500",
  repost: "M4 10V7h13M14 4l3 3-3 3M20 14v3H7M10 20l-3-3 3-3", more: "M5 12h.01M12 12h.01M19 12h.01", down: "M12 4v11M7 11l5 5 5-5M5 20h14",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1", translate: "M4 6h9M8.500 4v2M11.500 6c-1 4-4 7-7.500 8M6 9c1 2.500 3 4 5.500 5M12 20l4-10 4 10M13.500 17h5",
  play: "M8 5l11 7-11 7z", pause: "M8 5v14M16 5v14", rotate: "M4 9h11v11H4zM9 4h7a4 4 0 0 1 4 4v3M18 9l2 2 2-2", up: "M12 20V5M6 11l6-6 6 6",
  out: "M13 5h6v6M19 5l-9 9M17 14v5H5V7h5",
};
// Знак лицензии для меню: программа свободная, код открыт
const GPL = `<svg class="gpl" viewBox="0 0 64 32" role="img" aria-label="GPL 3.0"><rect x="1" y="1" width="62" height="30" rx="8"/><path d="M17 11.500a5.500 5.500 0 1 0 0 9V16h-4M23 22V10h4a3.700 3.700 0 0 1 0 7.400h-4M35 10v12h6M46 11.500c2-2.200 6-1.500 6 1.200 0 2-1.500 3-3.500 3 2.300 0 4 1.100 4 3.200 0 3.300-4.800 4-7 1.400"/></svg>`;
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
