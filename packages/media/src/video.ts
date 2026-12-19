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
const WORDS_AT = 0.3;
const WORDS_FOR = 0.9;
const FOOTER_AT = 1.4;

export interface VideoSettings {
  ffmpegPath: string;
  seconds: number;
  font: string;
}

/**
 * An upright video of the quote card. The words rise and fade in, then the
 * name, while a bar of the accent colour fills along the bottom. Silent, but
 * with a sound track, which some platforms need.
 */
export async function renderVideo(card: Card, target: string, settings: VideoSettings) {
  const folder = await mkdtemp(join(tmpdir(), "card-video-"));
  try {
    const { background, writing, footer } = await renderLayers({ ...card, width: WIDTH, height: HEIGHT }, settings.font);
    const files = { back: join(folder, "back.png"), words: join(folder, "words.png"), footer: join(folder, "footer.png") };
    await Promise.all([
      writeFile(files.back, background),
      writeFile(files.words, writing),
      ...(footer ? [writeFile(files.footer, footer)] : []),
    ]);
    const seconds = settings.seconds;
    const still = ["-loop", "1", "-framerate", String(FPS), "-t", String(seconds), "-i"];
    // The words start 70 pixels low and rise into place as they fade in.
    const rise = `max(0,${RISE}*(1-(t-${WORDS_AT})/${WORDS_FOR}))`;
    const chain = [
      `[1]format=rgba,fade=in:st=${WORDS_AT}:d=${WORDS_FOR}:alpha=1[words]`,
      `[0][words]overlay=x=0:y='${rise}':eval=frame[a]`,
      footer ? `[3]format=rgba,fade=in:st=${FOOTER_AT}:d=0.7:alpha=1[name];[a][name]overlay[b]` : "[a]null[b]",
      // The bar slides in from the left and reaches the right edge at the end.
      `[2]format=rgba[bar];[b][bar]overlay=x='-w+w*t/${seconds}':y=H-h:eval=frame,format=yuv420p[v]`,
    ].join(";");
    await run(
      settings.ffmpegPath,
      [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        ...still, files.back,
        ...still, files.words,
        "-f", "lavfi", "-i", `color=c=${card.accent}:s=${WIDTH}x${BAR_HEIGHT}:r=${FPS}:d=${seconds}`,
        ...(footer ? [...still, files.footer] : []),
        "-f", "lavfi", "-t", String(seconds), "-i", "anullsrc=r=44100:cl=stereo",
        "-filter_complex", chain,
        "-map", "[v]", "-map", `${footer ? 4 : 3}:a`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", String(FPS), "-c:a", "aac", "-shortest",
        "-movflags", "+faststart", "-f", "mp4", target,
      ],
      { timeout: 120_000 },
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
