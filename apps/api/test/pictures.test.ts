import { describe, expect, it } from "vitest";
import { createPictureFinder, type PictureHints } from "../src/pictures.ts";

const SHOT = `pic-${"a".repeat(64)}.jpg`;

function setup({ shot = null as { url: string; file: string } | null, showable = [] as string[], gone = [] as string[] } = {}) {
  const checked: string[] = [];
  const shots: string[] = [];
  const finder = createPictureFinder({
    media: {
      async screenshot(url) {
        shots.push(url);
        return shot && { ...shot, path: shot.file, title: "" };
      },
      async canShow(url) {
        checked.push(url);
        return showable.includes(url);
      },
      async hasPicture(name) {
        return !gone.includes(name);
      },
    },
    blockedHosts: [],
    allowPrivateNetwork: true,
  });
  return { finder, checked, shots };
}

const find = (finder: ReturnType<typeof setup>["finder"], hints: PictureHints) => finder.find("u1", hints);

describe("finding a real picture for a post", () => {
  it("prefers the item's own picture, kept as a link, and labels it with the website", async () => {
    const own = "https://github.com/user-attachments/assets/abc";
    const { finder, shots } = setup({ showable: [own], shot: { url: "https://erp.example.com/", file: SHOT } });
    const found = await find(finder, {
      website: "https://erp.example.com",
      media: [{ url: "https://youtu.be/x", kind: "video" }, { url: own, kind: "image", alt: "Invoices" }],
    });
    expect(found).toEqual({ picture: own, pictureLabel: "erp.example.com" });
    expect(shots).toEqual([]);
  });

  it("then a screenshot of the website, then the README's pictures", async () => {
    const { finder } = setup({ shot: { url: "https://erp.example.com/", file: SHOT } });
    expect(await find(finder, { website: "https://erp.example.com", media: [{ url: "https://a.test/dead.png", kind: "image" }] }))
      .toEqual({ picture: SHOT, pictureLabel: "erp.example.com" });

    const readme = "https://raw.githubusercontent.com/a/b/main/s.png";
    const { finder: noSite, checked } = setup({ showable: [readme] });
    expect(await find(noSite, { images: ["https://raw.githubusercontent.com/a/b/main/gone.png", readme], label: "github.com/a/b" }))
      .toEqual({ picture: readme, pictureLabel: "github.com/a/b" });
    expect(checked).toHaveLength(2);
  });

  it("takes each website's screenshot once, and again once it was cleaned up", async () => {
    const { finder, shots } = setup({ shot: { url: "https://erp.example.com/", file: SHOT } });
    await find(finder, { website: "https://erp.example.com" });
    await find(finder, { website: "https://erp.example.com" });
    expect(shots).toHaveLength(1);

    const cleaned = setup({ shot: { url: "https://erp.example.com/", file: SHOT }, gone: [SHOT] });
    await find(cleaned.finder, { website: "https://erp.example.com" });
    await find(cleaned.finder, { website: "https://erp.example.com" });
    expect(cleaned.shots).toHaveLength(2);
  });

  it("doesn't use a screenshot of a hosting company's login page", async () => {
    const { finder } = setup({ shot: { url: "https://vercel.com/login?next=erp", file: SHOT } });
    expect(await find(finder, { website: "https://erp.vercel.app" })).toBeNull();
  });

  it("gives a private repo only the screenshot, as its links need the user's token", async () => {
    const link = "https://raw.githubusercontent.com/a/secret/main/s.png";
    const { finder, checked } = setup({ showable: [link] });
    expect(await find(finder, { private: true, images: [link], media: [{ url: link, kind: "image" }] })).toBeNull();
    expect(checked).toEqual([]);
  });

  it("finds nothing when the source offers nothing", async () => {
    expect(await find(setup().finder, {})).toBeNull();
  });
});

describe("what the website's browser may load", () => {
  it("refuses private addresses and other kinds of link", async () => {
    let allow!: (url: string) => Promise<boolean>;
    const finder = createPictureFinder({
      media: {
        async screenshot(_url, check) {
          allow = check;
          return null;
        },
        canShow: async () => false,
        hasPicture: async () => false,
      },
      blockedHosts: ["blocked.example"],
    });
    await finder.find("u1", { website: "https://site.example" });
    expect(await allow("http://127.0.0.1:4000/api")).toBe(false);
    expect(await allow("http://localhost:5432")).toBe(false);
    expect(await allow("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(await allow("file:///etc/passwd")).toBe(false);
    expect(await allow("https://cdn.blocked.example/x.js")).toBe(false);
    expect(await allow("data:image/png;base64,AAAA")).toBe(true);
  });
});
