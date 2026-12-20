// Every theme is two colors, a pattern and light or dark. The rest is derived,
// so a college needs only its colors and text always stays readable.

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, share) => {
  const [x, y] = [rgb(a), rgb(b)];
  return hex(x.map((v, i) => v + (y[i] - v) * share));
};
const luminance = (color) => {
  const [r, g, b] = rgb(color).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const NEAR_BLACK = "#141211";
export const inkOn = (color) =>
  contrast(color, "#ffffff") >= contrast(color, NEAR_BLACK) ? "#ffffff" : NEAR_BLACK;

/** Nudge `color` toward black or white until it reads on `background`. */
export function readable(color, background, ratio = 4.5) {
  const toward = luminance(background) > 0.18 ? "#000000" : "#ffffff";
  for (let share = 0; share < 1; share += 0.05) {
    const next = mix(color, toward, share);
    if (contrast(next, background) >= ratio) return next;
  }
  return toward;
}

const FOOD_COLORS = { calories: null, fat: "#E9A320", carbs: "#3D8BDB", fiber: "#43A868", protein: "#E5533D" };

export function palette({ colors: [primary, secondary], dark }) {
  const bg = dark ? mix("#0E0D10", primary, 0.1) : mix("#FFFFFF", primary, 0.13);
  const surface = dark ? mix("#18171B", primary, 0.12) : mix("#FFFFFF", primary, 0.03);
  const raised = dark ? mix("#242228", primary, 0.14) : mix("#FFFFFF", primary, 0.2);
  const ink = dark ? "#F6F3EE" : mix(NEAR_BLACK, primary, 0.08);
  const heroInk = inkOn(primary);
  const button = contrast(secondary, primary) >= 3 ? secondary : heroInk;
  const vars = {
    bg, surface, raised, ink,
    muted: readable(mix(ink, bg, 0.38), bg),
    line: mix(bg, ink, 0.16),
    primary, "primary-ink": heroInk,
    button, "button-ink": inkOn(button),
    accent: readable(primary, surface),
    "accent-fill": readable(primary, surface, 3),
  };
  vars["accent-ink"] = inkOn(vars["accent-fill"]);
  for (const [name, color] of Object.entries(FOOD_COLORS)) {
    if (!color) continue;
    vars[name] = color;
    vars[`${name}-text`] = readable(color, surface);
  }
  return vars;
}

export const THEMES = [
  { id: "lunch-tray", name: "Lunch Tray", colors: ["#17877F", "#FFD447"], pattern: "dots" },
  { id: "diner", name: "Diner", colors: ["#D32F3C", "#FFF3DC"], pattern: "check" },
  { id: "matcha", name: "Matcha", colors: ["#8DB356", "#2E3D1F"], pattern: "waves" },
  { id: "strawberry-milk", name: "Strawberry Milk", colors: ["#F58FB0", "#5A1832"], pattern: "dots" },
  { id: "blueberry", name: "Blueberry", colors: ["#4453C6", "#FFC95C"], pattern: "waves" },
  { id: "late-night", name: "Late Night", colors: ["#FF8A3D", "#24153F"], pattern: "grid", dark: true },
  { id: "espresso", name: "Espresso", colors: ["#C98B55", "#23150C"], pattern: "stripes", dark: true },
];

export const collegeThemes = (college) =>
  college?.colors
    ? [
        { id: "college-day", name: `${college.team} Day`, ...pick(college) },
        { id: "college-night", name: `${college.team} Night`, ...pick(college), dark: true },
      ]
    : [];
const pick = ({ colors, pattern }) => ({ colors, pattern: pattern || "stripes" });

export function findTheme(id, college, custom) {
  if (id === "custom" && custom) return { id, name: "My Colors", pattern: "dots", ...custom };
  return [...collegeThemes(college), ...THEMES].find((t) => t.id === id) || THEMES[0];
}
