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

it("deletes only files nobody has used for a while", async () => {
  const m = media();
  const old = await m.card(card);
  const recent = await m.card({ ...card, text: "Other" });
  const longAgo = new Date(Date.now() - 40 * 86_400_000);
  await utimes(old, longAgo, longAgo);
  expect(await m.prune(30)).toBe(1);
  expect((await stat(recent)).size).toBeGreaterThan(0);
});
