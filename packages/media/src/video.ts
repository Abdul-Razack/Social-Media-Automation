import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { renderLayers, type Card } from "./card.ts";

const run = promisify(execFile);

export interface VideoSettings {
  ffmpegPath: string;
  seconds: number;
  font: string;
}

/** An upright video of the quote card, with the words fading in. Silent, but with a sound track, which some platforms need. */
export async function renderVideo(card: Card, target: string, settings: VideoSettings) {
  const folder = await mkdtemp(join(tmpdir(), "card-video-"));
  try {
    const { background, writing } = await renderLayers({ ...card, width: 1080, height: 1920 }, settings.font);
    const [back, front] = [join(folder, "back.png"), join(folder, "front.png")];
    await Promise.all([writeFile(back, background), writeFile(front, writing)]);
    const still = ["-loop", "1", "-framerate", "30", "-t", String(settings.seconds), "-i"];
    await run(
      settings.ffmpegPath,
      [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        ...still, back,
        ...still, front,
        "-f", "lavfi", "-t", String(settings.seconds), "-i", "anullsrc=r=44100:cl=stereo",
        "-filter_complex", "[1]format=rgba,fade=in:st=0.3:d=0.9:alpha=1[words];[0][words]overlay,format=yuv420p[v]",
        "-map", "[v]", "-map", "2:a",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-shortest",
        "-movflags", "+faststart", "-f", "mp4", target,
      ],
      { timeout: 120_000 },
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
