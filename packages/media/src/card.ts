import sharp from "sharp";

export interface Card {
  text: string;
  /** Shown small at the bottom. Can be empty. */
  name: string;
  background: string;
  ink: string;
  accent: string;
  width: number;
  height: number;
}

// Each of these has its own font, named after it. Left to itself, the text
// engine can take one word from two fonts, which breaks letters apart.
const SCRIPTS = [
  "Arabic", "Armenian", "Bengali", "Devanagari", "Ethiopic", "Georgian", "Gujarati", "Gurmukhi", "Hebrew",
  "Kannada", "Khmer", "Lao", "Malayalam", "Myanmar", "Oriya", "Sinhala", "Tamil", "Telugu", "Thai",
].map((name) => ({ name, pattern: new RegExp(`\\p{Script=${name}}`, "u") }));

export const fontsFor = (text: string, font: string) =>
  [...SCRIPTS.filter(({ pattern }) => pattern.test(text)).map(({ name }) => `Noto Sans ${name}`), font].join(",");

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Pango lays out the text, so every language with a font on the server works, including right-to-left. */
async function renderText(text: string, options: { colour: string; size: number; width: number; font: string; weight: string }) {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${options.colour}" weight="${options.weight}">${escape(text)}</span>`,
      font: `${fontsFor(text, options.font)} ${Math.round(options.size)}`,
      // At 72 DPI a point is a pixel.
      dpi: 72,
      width: options.width,
      wrap: "word-char",
      rgba: true,
      spacing: Math.round(options.size * 0.2),
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Mixes two #rrggbb colours: 0 gives the first, 1 the second. */
export function mix(a: string, b: string, amount: number) {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(a, at) * (1 - amount) + channel(b, at) * amount).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Light ink means a dark card, and the other way round. */
const isDark = (card: Card) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(card.ink.slice(at, at + 2), 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 128;
};

/** A soft gradient with a glow of the accent colour, and a large opening quote mark. Drawn as SVG. */
function backgroundSvg(card: Card, margin: number, footerLine: number | null) {
  const { width, height, background, accent, ink } = card;
  const light = mix(background, "#ffffff", isDark(card) ? 0.07 : 0.5);
  const deep = mix(background, "#000000", isDark(card) ? 0.25 : 0.04);
  const mark = Math.round(width * 0.2);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <defs>
    <linearGradient id="base" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${deep}"/>
    </linearGradient>
    <radialGradient id="glow" cx="1" cy="0" r="0.75">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.28"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="0" cy="1" r="0.6">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.12"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#base)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect width="100%" height="100%" fill="url(#glow2)"/>
  <text x="${margin - Math.round(mark * 0.04)}" y="${margin + Math.round(mark * 0.72)}" font-family="Noto Serif, DejaVu Serif, serif"
    font-weight="bold" font-size="${mark}" fill="${accent}">&#8220;</text>
  ${footerLine === null ? "" : `<rect x="${margin}" y="${footerLine}" width="${width - margin * 2}" height="${Math.max(2, Math.round(width * 0.002))}" fill="${ink}" fill-opacity="0.18"/>`}
</svg>`);
}

/**
 * The card in three layers: background, writing and footer. A video shows
 * them one after the other; a card puts them together.
 */
export async function renderLayers(card: Card, font: string) {
  const { width, height } = card;
  const margin = Math.round(width * 0.09);
  const transparent = { width, height, channels: 4 as const, background: "#00000000" };

  // The footer: a dot of the accent colour, and the name.
  let footer: Buffer | null = null;
  let footerTop = height - margin;
  if (card.name.trim()) {
    const size = width * 0.034;
    const name = await renderText(card.name, {
      colour: mix(card.ink, card.background, 0.2), size, width: width - margin * 2 - Math.round(size * 1.4), font, weight: "bold",
    });
    footerTop = height - margin - name.height;
    const dot = Math.round(size * 0.55);
    footer = await sharp({ create: transparent })
      .composite([
        {
          input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${dot}" height="${dot}"><circle cx="${dot / 2}" cy="${dot / 2}" r="${dot / 2}" fill="${card.accent}"/></svg>`),
          left: margin, top: footerTop + Math.round((name.height - dot) / 2),
        },
        { input: name.data, left: margin + Math.round(size * 1.1), top: footerTop },
      ])
      .png()
      .toBuffer();
  }
  const footerLine = footer ? footerTop - Math.round(margin * 0.55) : null;

  // The quote, as large as fits between the quote mark and the footer.
  const top = margin + Math.round(width * 0.17);
  const bottom = (footerLine ?? height - margin) - Math.round(margin * 0.6);
  const room = { width: width - margin * 2, height: bottom - top };
  let writing: Buffer = await sharp({ create: transparent }).png().toBuffer();
  if (card.text.trim()) {
    const draw = (size: number) =>
      renderText(card.text, { colour: card.ink, size, width: room.width, font, weight: "bold" });
    // Tall videos have room for bigger words.
    let size = width * (height / width > 1.5 ? 0.1 : 0.08);
    let quote = await draw(size);
    while (quote.height > room.height && size > width * 0.02) quote = await draw((size *= 0.92));
    writing = await sharp({ create: transparent })
      .composite([{ input: quote.data, left: margin, top: top + Math.max(0, Math.round((room.height - quote.height) / 2)) }])
      .png()
      .toBuffer();
  }

  const background = await sharp(backgroundSvg(card, margin, footerLine)).png().toBuffer();
  return { background, writing, footer };
}

/** A JPEG, because Instagram accepts nothing else. */
export async function renderCard(card: Card, font: string) {
  const { background, writing, footer } = await renderLayers(card, font);
  return sharp(background)
    .composite([{ input: writing }, ...(footer ? [{ input: footer }] : [])])
    .flatten({ background: card.background })
    .jpeg({ quality: 92 })
    .toBuffer();
}
