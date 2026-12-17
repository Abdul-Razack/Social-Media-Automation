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

/** The background and the writing as separate pictures, so a video can fade the writing in. */
export async function renderLayers(card: Card, font: string) {
  const { width, height } = card;
  const margin = Math.round(width * 0.09);
  const bar = { width: Math.round(width * 0.11), height: Math.round(width * 0.012) };
  const room = { width: width - margin * 2, height: height - margin * 4 - bar.height };

  const layers: { input: Buffer; left: number; top: number }[] = [];
  if (card.text.trim()) {
    // The largest size that fits.
    const draw = (size: number) =>
      renderText(card.text, { colour: card.ink, size, width: room.width, font, weight: "bold" });
    let size = width * 0.085;
    let quote = await draw(size);
    while (quote.height > room.height && size > width * 0.02) quote = await draw((size *= 0.9));
    const top = Math.max(margin * 2, Math.round((height - quote.height) / 2));
    layers.push({ input: quote.data, left: margin, top });
  }
  if (card.name.trim()) {
    const name = await renderText(card.name, {
      colour: card.accent, size: width * 0.032, width: room.width, font, weight: "normal",
    });
    layers.push({ input: name.data, left: margin, top: height - margin - name.height });
  }

  const background = await sharp({ create: { width, height, channels: 4, background: card.background } })
    .composite([
      { input: { create: { ...bar, channels: 4, background: card.accent } }, left: margin, top: margin },
    ])
    .png()
    .toBuffer();

  const writing = await sharp({ create: { width, height, channels: 4, background: "#00000000" } })
    .composite(layers)
    .png()
    .toBuffer();
  return { background, writing };
}

/** A JPEG, because Instagram accepts nothing else. */
export async function renderCard(card: Card, font: string) {
  const { background, writing } = await renderLayers(card, font);
  return sharp(background)
    .composite([{ input: writing }])
    .flatten({ background: card.background })
    .jpeg({ quality: 92 })
    .toBuffer();
}
