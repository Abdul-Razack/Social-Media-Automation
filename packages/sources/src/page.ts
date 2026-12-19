import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import robotsParser from "robots-parser";
import { SourceError } from "./errors.ts";
import { htmlMedia } from "./media.ts";
import { checkStatus } from "./safe-fetch.ts";
import { htmlToText, oneLine, parseDate, withScheme } from "./text.ts";
import type { ReadSource, SourceContext } from "./types.ts";

const MIN_ARTICLE_LENGTH = 200;

/** Follows the site's robots.txt. No file means reading is fine. */
async function checkRobots(address: string, context: SourceContext) {
  const robotsUrl = new URL("/robots.txt", address).href;
  const response = await context.fetch(robotsUrl, { signal: context.signal });
  if (response.status >= 500) throw new SourceError("unavailable");
  if (response.status >= 400) return;
  if (robotsParser(robotsUrl, response.text).isDisallowed(address, context.settings.userAgent)) {
    throw new SourceError("robots");
  }
}

export const readPage: ReadSource = async (config, context) => {
  const address = withScheme(config.address);
  if (!URL.canParse(address)) throw new SourceError("bad_address");
  await checkRobots(address, context);
  const response = await context.fetch(address, { signal: context.signal });
  checkStatus(response.status);
  // A redirect can lead to another site, which has its own rules.
  if (new URL(response.url).origin !== new URL(address).origin) {
    await checkRobots(response.url, context);
  }
  const type = response.headers.get("content-type") ?? "text/html";
  if (!/html|text\/plain/i.test(type)) throw new SourceError("not_text");

  const { document } = parseHTML(response.text);
  const declaredDate = document
    .querySelector('meta[property="article:published_time"], meta[name="date"]')
    ?.getAttribute("content");
  // Read before Readability, which changes the page.
  const sharePicture = document
    .querySelector('meta[property="og:image"], meta[property="og:image:url"], meta[name="twitter:image"]')
    ?.getAttribute("content");
  const article = new Readability(document as never).parse();
  const text = htmlToText(article?.content ?? "");
  if (text.length < MIN_ARTICLE_LENGTH) throw new SourceError("no_article");

  const title = oneLine(article?.title ?? "") || new URL(response.url).hostname;
  return {
    name: title,
    address: response.url,
    items: [
      {
        externalId: "page",
        kind: "article",
        title,
        text,
        url: response.url,
        publishedAt: parseDate(article?.publishedTime ?? declaredDate, context.now),
        media: htmlMedia(article?.content ?? "", response.url, sharePicture),
      },
    ],
  };
};
