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
  /**
   * A picture of the project, shown in a browser frame under the words instead of a quote.
   * Given as a link or a screenshot's file name; the picture itself when it's drawn.
   */
  picture?: string | Buffer;
  /** Written in the frame's address bar, such as the website's name. */
  pictureLabel?: string;
  /** In a browser window under the words (the default), or filling the whole card behind them. */
  pictureStyle?: "window" | "full";
  /** Which part of the picture to show when it has to be cut to fit. Top by default. */
  pictureFocus?: "top" | "center" | "bottom";
}

const sharpPosition = (focus: Card["pictureFocus"]) => (focus === "center" ? "centre" : (focus ?? "top"));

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
function backgroundSvg(card: Card, margin: number, footerLine: number | null, quoteMark = true) {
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
  ${quoteMark ? `<text x="${margin - Math.round(mark * 0.04)}" y="${margin + Math.round(mark * 0.72)}" font-family="Noto Serif, DejaVu Serif, serif"
    font-weight="bold" font-size="${mark}" fill="${accent}">&#8220;</text>` : ""}
  ${footerLine === null ? "" : `<rect x="${margin}" y="${footerLine}" width="${width - margin * 2}" height="${Math.max(2, Math.round(width * 0.002))}" fill="${ink}" fill-opacity="0.18"/>`}
</svg>`);
}

/**
 * The card in three layers: background, writing and footer. A video shows
 * them one after the other; a card puts them together.
 */
export async function renderLayers(asked: Card, font: string) {
  const full = Boolean(asked.picture) && asked.pictureStyle === "full";
  // Over a picture the words are white, on a dark shade, whatever the card's colours.
  const card = full ? { ...asked, ink: "#ffffff", background: "#101010" } : asked;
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

  if (full) return fullPictureLayers(card, font, { margin, transparent, footer, footerLine });
  if (card.picture) return pictureLayers(card, font, { margin, transparent, footer, footerLine });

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
  return { background, writing, footer, picture: null as Buffer | null };
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The words at the top, and the project's picture in a browser window under them. */
async function pictureLayers(
  card: Card,
  font: string,
  { margin, transparent, footer, footerLine }: {
    margin: number;
    transparent: { width: number; height: number; channels: 4; background: string };
    footer: Buffer | null;
    footerLine: number | null;
  },
) {
  const { width, height } = card;
  const inner = width - margin * 2;

  // The words: as large as fits in the top part.
  let words: { data: Buffer; height: number } | null = null;
  if (card.text.trim()) {
    const draw = (size: number) => renderText(card.text, { colour: card.ink, size, width: inner, font, weight: "bold" });
    let size = width * (height / width > 1.5 ? 0.075 : 0.058);
    words = await draw(size);
    while (words.height > height * 0.3 && size > width * 0.02) words = await draw((size *= 0.92));
  }
  const gap = Math.round(width * 0.055);

  // The window: a bar with three dots and the address, then the picture, cut to fit from the top.
  const bar = Math.round(width * 0.045);
  const radius = Math.round(width * 0.022);
  const bottom = (footerLine ?? height - margin) - Math.round(width * 0.05);
  const room = bottom - margin - (words ? words.height + gap : 0) - bar;
  const shot = sharp(card.picture!);
  const { width: shotWidth = 1, height: shotHeight = 1 } = await shot.metadata();
  const imageHeight = Math.max(Math.round(inner * 0.3), Math.min(room, Math.round((inner * shotHeight) / shotWidth)));
  const image = await shot.resize({ width: inner, height: imageHeight, fit: "cover", position: sharpPosition(card.pictureFocus) }).jpeg({ quality: 90 }).toBuffer();
  const frameHeight = bar + imageHeight;
  // A short page leaves room over: the words and window sit in the middle of it, not at the top.
  const top = margin + Math.max(0, Math.round((room - imageHeight) / 2));
  const frameTop = top + (words ? words.height + gap : 0);
  const writing = await sharp({ create: transparent })
    .composite(words ? [{ input: words.data, left: margin, top }] : [])
    .png()
    .toBuffer();
  const dark = mix(card.background, "#000000", 0.35);
  const chrome = isDark(card) ? mix(card.background, "#ffffff", 0.14) : "#ececec";
  const pill = isDark(card) ? mix(card.background, "#ffffff", 0.07) : "#ffffff";
  const dot = Math.round(bar * 0.24);
  // Long addresses (like preview links) are cut to fit the address bar.
  const address = card.pictureLabel ?? "";
  const label = escapeXml(address.length > 40 ? `${address.slice(0, 39)}…` : address);
  const shadow = Math.round(width * 0.03);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">
  <defs>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${shadow / 2}"/></filter>
    <clipPath id="window"><rect x="${margin}" y="${frameTop}" width="${inner}" height="${frameHeight}" rx="${radius}"/></clipPath>
  </defs>
  <rect x="${margin}" y="${frameTop + shadow / 2}" width="${inner}" height="${frameHeight}" rx="${radius}" fill="${dark}" fill-opacity="0.55" filter="url(#shadow)"/>
  <g clip-path="url(#window)">
    <rect x="${margin}" y="${frameTop}" width="${inner}" height="${bar}" fill="${chrome}"/>
    ${["#ff5f57", "#febc2e", "#28c840"].map((colour, index) => `<circle cx="${margin + bar * 0.55 + index * dot * 3.2}" cy="${frameTop + bar / 2}" r="${dot}" fill="${colour}"/>`).join("")}
    ${label ? `<rect x="${margin + inner * 0.25}" y="${frameTop + bar * 0.2}" width="${inner * 0.5}" height="${bar * 0.6}" rx="${bar * 0.3}" fill="${pill}"/>
    <text x="${margin + inner / 2}" y="${frameTop + bar * 0.64}" text-anchor="middle" font-family="${font}, sans-serif" font-size="${Math.round(bar * 0.34)}" fill="${card.ink}" fill-opacity="0.75">${label}</text>` : ""}
    <image x="${margin}" y="${frameTop + bar}" width="${inner}" height="${imageHeight}" preserveAspectRatio="none" xlink:href="data:image/jpeg;base64,${image.toString("base64")}"/>
  </g>
</svg>`;
  const picture = await sharp(Buffer.from(svg)).png().toBuffer();
  const background = await sharp(backgroundSvg(card, margin, footerLine, false)).png().toBuffer();
  return { background, writing, footer, picture };
}

/** The picture fills the card, darkened at the bottom, with the words over it. */
async function fullPictureLayers(
  card: Card,
  font: string,
  { margin, transparent, footer, footerLine }: {
    margin: number;
    transparent: { width: number; height: number; channels: 4; background: string };
    footer: Buffer | null;
    footerLine: number | null;
  },
) {
  const { width, height } = card;
  const picture = await sharp(card.picture!)
    .resize({ width, height, fit: "cover", position: sharpPosition(card.pictureFocus) })
    .png()
    .toBuffer();
  const line = footerLine ?? height - margin;
  const shade = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#000" stop-opacity="0.05"/><stop offset="0.4" stop-color="#000" stop-opacity="0.15"/>
    <stop offset="0.7" stop-color="#000" stop-opacity="0.72"/><stop offset="1" stop-color="#000" stop-opacity="0.9"/>
  </linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#shade)"/>
  <rect x="0" y="${height - Math.round(width * 0.012)}" width="${width}" height="${Math.round(width * 0.012)}" fill="${card.accent}"/>
  ${footerLine === null ? "" : `<rect x="${margin}" y="${footerLine}" width="${width - margin * 2}" height="${Math.max(2, Math.round(width * 0.002))}" fill="#ffffff" fill-opacity="0.3"/>`}
</svg>`;
  const background = await sharp(picture).composite([{ input: Buffer.from(shade) }]).png().toBuffer();

  let writing: Buffer = await sharp({ create: transparent }).png().toBuffer();
  if (card.text.trim()) {
    const draw = (size: number) => renderText(card.text, { colour: "#ffffff", size, width: width - margin * 2, font, weight: "bold" });
    let size = width * (height / width > 1.5 ? 0.085 : 0.068);
    let words = await draw(size);
    while (words.height > height * 0.4 && size > width * 0.02) words = await draw((size *= 0.92));
    const top = line - Math.round(margin * 0.6) - words.height;
    writing = await sharp({ create: transparent }).composite([{ input: words.data, left: margin, top }]).png().toBuffer();
  }
  return { background, writing, footer, picture: null as Buffer | null };
}

/** A JPEG, because Instagram accepts nothing else. */
export async function renderCard(card: Card, font: string) {
  const { background, writing, footer, picture } = await renderLayers(card, font);
  return sharp(background)
    .composite([...(picture ? [{ input: picture }] : []), { input: writing }, ...(footer ? [{ input: footer }] : [])])
    .flatten({ background: card.background })
    .jpeg({ quality: 92 })
    .toBuffer();
}
