import { chromium } from "playwright-core";

export interface ScreenshotOptions {
  chromePath: string;
  /** Checked for the page and for everything it loads, so a site can't make us open a private network. */
  allow: (url: string) => Promise<boolean>;
  timeoutMs?: number;
}

export interface Screenshot {
  bytes: Buffer;
  /** Where the browser ended up, after any redirects. */
  url: string;
  title: string;
}

const VIEWPORT = { width: 1440, height: 900 };
const MAX_HEIGHT = 2000;

/** Opens a website in a hidden Chrome and photographs the top of the page. Null when it can't. */
export async function takeScreenshot(url: string, options: ScreenshotOptions): Promise<Screenshot | null> {
  const timeout = options.timeoutMs ?? 25_000;
  if (!(await options.allow(url))) return null;
  const browser = await chromium.launch({
    executablePath: options.chromePath,
    headless: true,
    // Chrome's own sandbox can't start for the root user, which is usual in containers.
    args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
    timeout,
  });
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      acceptDownloads: false,
      serviceWorkers: "block",
      locale: "en-US",
    });
    const page = await context.newPage();
    await page.route("**/*", async (route) => {
      const allowed = await options.allow(route.request().url()).catch(() => false);
      return allowed ? route.continue() : route.abort("blockedbyclient");
    });
    page.setDefaultTimeout(timeout);
    const response = await page.goto(url, { waitUntil: "load", timeout });
    // A "not found" or error page is no picture of the project.
    if (!response || response.status() >= 400) return null;
    // Most sites draw a little more after loading. Waiting for quiet is a bonus, not a must.
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(800);
    const finalUrl = page.url();
    if (!(await options.allow(finalUrl))) return null;
    // More than one screen, so tall cards and videos can show more of the page. Each card cuts it to fit from the top.
    // Run in the page, so it's written as text: this package has no browser types.
    const pageHeight = Number(await page.evaluate("document.documentElement.scrollHeight").catch(() => 0)) || VIEWPORT.height;
    const height = Math.min(Math.max(pageHeight, VIEWPORT.height), MAX_HEIGHT);
    const bytes = await page.screenshot({
      type: "png", animations: "disabled", fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height },
    });
    return { bytes, url: finalUrl, title: await page.title().catch(() => "") };
  } catch {
    return null;
  } finally {
    await browser.close().catch(() => {});
  }
}
