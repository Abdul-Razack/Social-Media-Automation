/** The kinds of source users can add. Safe to import in the browser. */
export const SOURCE_TYPES = [
  {
    id: "github",
    name: "GitHub repo",
    description: "Releases, merged pull requests, commits and the README of a repo. A private repo needs your own GitHub token, saved below.",
    addressLabel: "Repo link",
    placeholder: "https://github.com/owner/repo",
  },
  {
    id: "feed",
    name: "Blog or news site",
    description: "New articles as they come out. Paste the site or its RSS feed.",
    addressLabel: "Site or feed link",
    placeholder: "https://example.com/blog",
  },
  {
    id: "page",
    name: "One web page",
    description: "A single article or page.",
    addressLabel: "Page link",
    placeholder: "https://example.com/article",
  },
] as const;

export type SourceType = (typeof SOURCE_TYPES)[number]["id"];

export const SOURCE_TYPE_IDS = SOURCE_TYPES.map((type) => type.id) as [SourceType, ...SourceType[]];
