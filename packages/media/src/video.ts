import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { renderLayers, type Card } from "./card.ts";

const run = promisify(execFile);

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 30;
const BAR_HEIGHT = 12;
const RISE = 70;
const RISE_FOR = 0.9;
const WORDS_AT = 0.3;
const PICTURE_AT = 0.9;
const FOOTER_AT = 1.4;

export interface VideoSettings {
  ffmpegPath: string;
  seconds: number;
  font: string;
}

/**
 * An upright video of the card. The words rise and fade in, then the project's
 * picture if there is one, then the name, while a bar of the accent colour
 * fills along the bottom. Silent, but with a sound track, which some platforms need.
 */
export async function renderVideo(card: Card, target: string, settings: VideoSettings) {
  const folder = await mkdtemp(join(tmpdir(), "card-video-"));
  try {
    const layers = await renderLayers({ ...card, width: WIDTH, height: HEIGHT }, settings.font);
    const seconds = settings.seconds;
    const still = (file: string) => ["-loop", "1", "-framerate", String(FPS), "-t", String(seconds), "-i", file];
    const inputs: string[] = [];
    let count = 0;
    const add = async (name: string, bytes: Buffer) => {
      const file = join(folder, `${name}.png`);
      await writeFile(file, bytes);
      inputs.push(...still(file));
      return count++;
    };
    const back = await add("back", layers.background);
    const words = await add("words", layers.writing);
    const picture = layers.picture ? await add("picture", layers.picture) : null;
    const footer = layers.footer ? await add("footer", layers.footer) : null;
    inputs.push("-f", "lavfi", "-i", `color=c=${card.accent}:s=${WIDTH}x${BAR_HEIGHT}:r=${FPS}:d=${seconds}`);
    const bar = count++;
    inputs.push("-f", "lavfi", "-t", String(seconds), "-i", "anullsrc=r=44100:cl=stereo");
    const sound = count++;

    // Each layer starts a little low and rises into place as it fades in.
    const rise = (at: number, by: number) => `max(0,${by}*(1-(t-${at})/${RISE_FOR}))`;
    const enter = (input: number, at: number, by: number, from: string, to: string) =>
      `[${input}]format=rgba,fade=in:st=${at}:d=${RISE_FOR}:alpha=1[l${input}];[${from}][l${input}]overlay=x=0:y='${rise(at, by)}':eval=frame[${to}]`;
    const chain = [
      enter(words, WORDS_AT, RISE, String(back), "a"),
      picture === null ? "[a]null[b]" : enter(picture, PICTURE_AT, RISE * 1.5, "a", "b"),
      footer === null ? "[b]null[c]" : `[${footer}]format=rgba,fade=in:st=${picture === null ? FOOTER_AT : FOOTER_AT + 0.4}:d=0.7:alpha=1[name];[b][name]overlay[c]`,
      // The bar slides in from the left and reaches the right edge at the end.
      `[${bar}]format=rgba[bar];[c][bar]overlay=x='-w+w*t/${seconds}':y=H-h:eval=frame,format=yuv420p[v]`,
    ].join(";");
    await run(
      settings.ffmpegPath,
      [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        ...inputs,
        "-filter_complex", chain,
        "-map", "[v]", "-map", `${sound}:a`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", String(FPS), "-c:a", "aac", "-shortest",
        "-movflags", "+faststart", "-f", "mp4", target,
      ],
      { timeout: 120_000 },
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
