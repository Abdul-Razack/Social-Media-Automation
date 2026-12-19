import { mkdtemp, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fontsFor } from "../src/card.ts";
import { createMedia, type Card } from "../src/index.ts";

const card: Card = {
  text: "The slowest part is never the code.", name: "Asha",
  background: "#14261c", ink: "#ffffff", accent: "#6fcf9a", width: 1080, height: 1350,
};
let folder: string;
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), "media-test-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));
const media = (ffmpegPath = "ffmpeg") => createMedia({ folder, ffmpegPath, seconds: 1, font: "Sans" });

it("makes a JPEG of the chosen size, in the chosen colours", async () => {
  const path = await media().card(card);
  expect(await sharp(path).metadata()).toMatchObject({ format: "jpeg", width: 1080, height: 1350 });
  // A gradient and a glow are laid over the colour, so on average it stays close to it.
  const { channels } = await sharp(path).stats();
  expect(channels.slice(0, 3).map(({ mean }, i) => Math.abs(mean - [0x14, 0x26, 0x1c][i]!) < 20)).toEqual([true, true, true]);
});

it.each(["word ".repeat(40), "x".repeat(200), "<b>&amp; </span>", "🚀", " "])("handles %s", async (text) => {
  expect((await sharp(await media().card({ ...card, text })).metadata()).height).toBe(1350);
});

it("uses a matching font for each writing system", () => {
  expect(fontsFor("Azure வேகம்", "Sans")).toBe("Noto Sans Tamil,Sans");
  expect(fontsFor("Plain", "Sans")).toBe("Sans");
});

it("makes each file once, even when asked twice at the same moment", async () => {
  const m = media();
  const [a, b] = await Promise.all([m.card(card), m.card(card)]);
  expect(a).toBe(b);
  expect(await m.card({ ...card, text: "Other" })).not.toBe(a);
  expect(await readdir(folder)).toHaveLength(2);
});

it("makes a video, and leaves nothing behind when that fails", async () => {
  const path = await media().video(card);
  expect((await readFile(path)).subarray(4, 8).toString()).toBe("ftyp");
  const broken = media("no-such-program");
  await expect(broken.video({ ...card, text: "Other" })).rejects.toThrow();
  await expect(broken.video({ ...card, text: "Other" })).rejects.toThrow();
  expect(await readdir(folder)).toHaveLength(1);
});

it("deletes what no open post needs, but not files made in the last hour", async () => {
  const m = media();
  const picture = (await m.savePicture(await photo(1600, 1000)))!;
  const open = { ...card, picture };
  const kept = [await m.card(open), join(folder, picture)];
  const published = await m.card({ ...card, text: "Published" });
  const justMade = await m.card({ ...card, text: "Just made" });
  const hourAgo = new Date(Date.now() - 2 * 3_600_000);
  for (const path of [...kept, published]) await utimes(path, hourAgo, hourAgo);

  expect(await m.prune([open])).toBe(1);
  expect((await readdir(folder)).sort()).toEqual([...kept, justMade].map((path) => path.split("/").at(-1)).sort());
  await expect(stat(published)).rejects.toThrow();
  // Nothing open any more: the screenshot goes too.
  for (const path of [...kept, justMade]) await utimes(path, hourAgo, hourAgo);
  expect(await m.prune([])).toBe(3);
});

it("makes a small copy of a card once, and prunes it with the card", async () => {
  const m = media();
  const small = await m.smallCard(card);
  const { width } = await sharp(small).metadata();
  expect(width).toBe(540);
  expect((await stat(small)).size).toBeLessThan((await stat(await m.card(card))).size);
  expect(await m.smallCard(card)).toBe(small);
  expect(await readdir(folder)).toHaveLength(2);
  expect(await m.prune([card], { minAgeMs: 0 })).toBe(0);
  expect(await m.prune([], { minAgeMs: 0 })).toBe(2);
});

it("draws a picture from a link without keeping it, and uses the quote card when the link is dead", async () => {
  const fetched: string[] = [];
  const shot = await photo(1600, 1000);
  const m = createMedia({
    folder, ffmpegPath: "ffmpeg", seconds: 1, font: "Sans",
    async loadPicture(url) {
      fetched.push(url);
      return url.endsWith("good.png") ? shot : null;
    },
  });
  expect(await m.canShow("https://a.test/good.png")).toBe(true);
  expect(await m.canShow("https://a.test/gone.png")).toBe(false);
  expect(await m.canShow("http://a.test/good.png")).toBe(false);

  const withLink = await m.card({ ...card, picture: "https://a.test/good.png" });
  const { channels } = await sharp(withLink).stats();
  expect(channels[0]!.mean).toBeGreaterThan(channels[1]!.mean + 30);
  // Fetched once for the check and the card, and only the card was written.
  expect(fetched.filter((url) => url.endsWith("good.png"))).toHaveLength(1);
  expect(await readdir(folder)).toEqual([withLink.split("/").at(-1)]);

  expect(await m.card({ ...card, picture: "https://a.test/gone.png" })).toBe(await m.card(card));
});

it("keeps recent previews in memory, failed ones too, and writes none of them", async () => {
  const fetched: string[] = [];
  const shot = await photo(1600, 1000);
  const m = createMedia({
    folder, ffmpegPath: "ffmpeg", seconds: 1, font: "Sans",
    async loadPicture(url) {
      fetched.push(url);
      return url.includes("good") ? shot : null;
    },
  });
  const links = Array.from({ length: 35 }, (_, index) => `https://a.test/good-${index}.png`);
  for (const link of links) expect(await m.preview(link)).toBeInstanceOf(Buffer);
  expect(await m.preview("https://a.test/gone.png")).toBeNull();
  // More links than the full pictures kept, so these come from the previews kept.
  const again = await Promise.all([m.preview(links[0]!), m.preview(links[0]!)]);
  expect(again[0]).toEqual(again[1]);
  expect(await m.preview("https://a.test/gone.png")).toBeNull();
  expect(fetched.filter((url) => url === links[0])).toHaveLength(1);
  expect(fetched.filter((url) => url.endsWith("gone.png"))).toHaveLength(1);
  // The large preview is made separately, and kept too.
  const large = await m.preview(links[0]!, { large: true });
  expect((await sharp(large!).metadata()).width).toBe(1600);
  expect(await readdir(folder)).toEqual([]);
});

const photo = (width: number, height: number, format: "png" | "jpeg" = "png") =>
  sharp({ create: { width, height, channels: 3, background: "#d04040" } }).toFormat(format).toBuffer();

it("saves a real picture once, by its content, and refuses ones too small to show", async () => {
  const m = media();
  const big = await photo(2400, 1200);
  const name = await m.savePicture(big);
  expect(name).toMatch(/^pic-[a-f\d]{64}\.jpg$/);
  expect(await m.savePicture(big)).toBe(name);
  expect(await sharp(join(folder, name!)).metadata()).toMatchObject({ format: "jpeg", width: 1600 });
  expect(await m.savePicture(await photo(300, 200))).toBeNull();
  expect(await m.savePicture(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
  expect(await m.savePicture(new TextEncoder().encode("not a picture"))).toBeNull();
});

it("puts the picture in the card, and uses the quote card when the picture is gone", async () => {
  const m = media();
  const picture = (await m.savePicture(await photo(1600, 1000)))!;
  const withPicture = await m.card({ ...card, picture, pictureLabel: "erp.example.com" });
  // The red screenshot fills a large part of the card.
  const { channels } = await sharp(withPicture).stats();
  expect(channels[0]!.mean).toBeGreaterThan(channels[1]!.mean + 30);

  const missing = await m.card({ ...card, picture: "pic-" + "0".repeat(64) + ".jpg" });
  expect(missing).toBe(await m.card(card));
});

it("only opens pictures from its own folder", async () => {
  const m = media();
  expect(await m.card({ ...card, picture: "../../etc/passwd" })).toBe(await m.card(card));
});
