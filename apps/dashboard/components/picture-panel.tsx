"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button, inputStyles, Notice, textLinkStyles } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Post } from "@/lib/server";

interface Choices {
  pictures: { url: string; alt?: string }[];
  website: string | null;
  label: string | null;
}
interface WebImage {
  url: string;
  title: string;
  page: string | null;
}
type Tab = "project" | "web" | "link" | "upload";

const TABS: { id: Tab; name: string; icon: IconName }[] = [
  { id: "project", name: "From this project", icon: "code" },
  { id: "web", name: "Search the web", icon: "search" },
  { id: "link", name: "Paste a link", icon: "link" },
  { id: "upload", name: "Upload", icon: "image" },
];
/** Big photos are made smaller in the browser first, so uploads stay quick. */
const UPLOAD_MAX_SIDE = 2400;

/**
 * A draft card is built again after every change, so an open panel would close
 * as soon as a picture is picked. The panel keeps what it needs here instead.
 */
interface Remembered {
  tab: Tab;
  search?: { query: string; images: WebImage[] | null; problem: string | null };
}
const remembered = new Map<string, Remembered>();

/** Whether a post's picture panel is open, and a way to open or close it. */
export function usePicturePanel(postId: string) {
  const [open, setOpen] = useState(() => remembered.has(postId));
  return [
    open,
    (next: boolean) => {
      if (next && !remembered.has(postId)) remembered.set(postId, { tab: "project" });
      if (!next) remembered.delete(postId);
      setOpen(next);
    },
  ] as const;
}

const message = (caught: unknown) => (caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
const previewOf = (url: string) => `/api/pictures/preview?url=${encodeURIComponent(url)}`;

/** Sends a picture as it is, or smaller when it's very big. */
export async function uploadable(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, UPLOAD_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 8 * 1024 * 1024) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), "image/jpeg", 0.9));
}

/** Change a post's picture, or how it's shown. Opens under the card. */
export function PicturePanel({ post, onClose }: { post: Post; onClose: () => void }) {
  const router = useRouter();
  const memory = remembered.get(post.id) ?? { tab: "project" };
  const [tab, setTabState] = useState<Tab>(memory.tab);
  const setTab = (next: Tab) => {
    remembered.set(post.id, { ...memory, tab: next });
    setTabState(next);
  };
  const [choices, setChoices] = useState<Choices | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState(post.pictureLabel ?? "");
  const shown = post.picture === true;

  useEffect(() => {
    api<Choices>("GET", `/api/posts/${post.id}/pictures`).then(setChoices, () => setChoices({ pictures: [], website: null, label: null }));
  }, [post.id]);

  async function change(what: string, send: () => Promise<unknown>) {
    setBusy(what);
    setError(null);
    try {
      await send();
      router.refresh();
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(null);
    }
  }
  const put = (what: string, body: object) => change(what, () => api("PUT", `/api/posts/${post.id}/picture`, body));

  return (
    <div className="grid gap-5 rounded-2xl border border-line bg-subtle/40 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Picture</h3>
        <Button size="sm" variant="ghost" icon="close" onClick={onClose}>
          Done
        </Button>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {/* How the picture is shown. */}
      <div className="grid gap-3 text-sm">
        <Choice
          label="Show"
          value={!shown ? "none" : post.pictureStyle}
          options={[
            { value: "window", name: "In a window", disabled: post.picture === null },
            { value: "full", name: "Full card", disabled: post.picture === null },
            { value: "none", name: "No picture" },
          ]}
          busy={busy !== null}
          onChange={(value) => put("style", value === "none" ? { none: true } : { style: value, show: true })}
        />
        {shown && (
          <Choice
            label="Part"
            value={post.pictureFocus}
            options={[
              { value: "top", name: "Top" },
              { value: "center", name: "Middle" },
              { value: "bottom", name: "Bottom" },
            ]}
            busy={busy !== null}
            onChange={(value) => put("focus", { focus: value })}
          />
        )}
        {shown && post.pictureStyle === "window" && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => (event.preventDefault(), put("label", { label }))}
          >
            <span className="w-14 text-muted">Address</span>
            <input
              aria-label="Address shown in the window"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              maxLength={60}
              placeholder="yourproject.com"
              className={`${inputStyles} min-h-8 max-w-64 flex-1`}
            />
            {label !== (post.pictureLabel ?? "") && (
              <Button type="submit" size="sm" variant="quiet" disabled={busy !== null}>
                Save
              </Button>
            )}
          </form>
        )}
      </div>

      {/* Where a new picture comes from. */}
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Choose a picture">
          {TABS.map(({ id, name, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${
                tab === id ? "border-accent/40 bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"
              }`}
            >
              <Icon name={icon} className="size-3.5" />
              {name}
            </button>
          ))}
        </div>

        {tab === "project" && (
          <div className="grid gap-3">
            {!choices && <p className="text-sm text-muted">Looking…</p>}
            {choices?.website && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
                <Icon name="globe" className="size-5 text-muted" />
                <span className="min-w-0 flex-1">
                  A fresh picture of <span className="font-medium">{new URL(choices.website).hostname}</span>
                </span>
                <Button size="sm" variant="quiet" onClick={() => put("screenshot", { screenshot: true })} disabled={busy !== null}>
                  {busy === "screenshot" ? "Taking it…" : "Take screenshot"}
                </Button>
              </div>
            )}
            {choices && choices.pictures.length > 0 && (
              <Grid
                pictures={choices.pictures.map(({ url, alt }) => ({ url, title: alt ?? "" }))}
                busy={busy}
                onPick={(url) => put(url, { link: url, ...(choices.label && !post.pictureLabel && { label: choices.label }) })}
              />
            )}
            {choices && !choices.website && choices.pictures.length === 0 && (
              <p className="text-sm text-muted">
                This project has no pictures or website we can use. Add screenshots to its README, or try another tab.
              </p>
            )}
          </div>
        )}

        {tab === "web" && <WebSearch postId={post.id} initial={post.cardText ?? post.source?.title ?? ""} busy={busy} onPick={(url) => put(url, { link: url })} />}

        {tab === "link" && <PasteLink busy={busy !== null} onUse={(url) => put("link", { link: url })} />}

        {tab === "upload" && (
          <Upload
            busy={busy === "upload"}
            onFile={(file) =>
              change("upload", async () => {
                const body = await uploadable(file);
                const response = await fetch(`/api/posts/${post.id}/picture/upload`, {
                  method: "POST",
                  headers: { "content-type": body.type || "image/jpeg" },
                  body,
                });
                if (!response.ok) throw new ApiError((await response.json().catch(() => null))?.message ?? "That picture couldn't be used.");
              })
            }
          />
        )}
      </div>
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  busy,
  onChange,
}: {
  label: string;
  value: T | "none";
  options: { value: T | "none"; name: string; disabled?: boolean }[];
  busy: boolean;
  onChange: (value: T | "none") => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-14 text-muted">{label}</span>
      <span className="inline-flex rounded-full border border-line bg-surface p-0.5" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            disabled={busy || option.disabled}
            onClick={() => value !== option.value && onChange(option.value)}
            className={`rounded-full px-3 py-1 font-medium disabled:opacity-40 ${
              value === option.value ? "bg-ink text-surface" : "text-muted hover:text-ink"
            }`}
          >
            {option.name}
          </button>
        ))}
      </span>
    </div>
  );
}

function Grid({ pictures, busy, onPick }: { pictures: { url: string; title: string }[]; busy: string | null; onPick: (url: string) => void }) {
  // Pictures that wouldn't load are hidden through state: removing them from the page behind React's back breaks the next render.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {pictures.filter(({ url }) => !broken.has(url)).map(({ url, title }) => (
        <li key={url}>
          <button
            type="button"
            onClick={() => onPick(url)}
            disabled={busy !== null}
            title={title || "Use this picture"}
            className="group relative block w-full overflow-hidden rounded-lg border border-line bg-surface hover:border-accent disabled:opacity-60"
          >
            <img
              src={previewOf(url)}
              alt={title || "A picture"}
              loading="lazy"
              className="aspect-[8/5] w-full object-cover"
              onError={() => setBroken((all) => new Set(all).add(url))}
            />
            <span className="absolute inset-x-0 bottom-0 bg-black/60 px-2 py-1 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100">
              {busy === url ? "Using…" : "Use this"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function WebSearch({
  postId,
  initial,
  busy,
  onPick,
}: {
  postId: string;
  initial: string;
  busy: string | null;
  onPick: (url: string) => void;
}) {
  const last = remembered.get(postId)?.search;
  const [query, setQuery] = useState(last?.query ?? initial.slice(0, 80));
  const [images, setImages] = useState<WebImage[] | null>(last?.images ?? null);
  const [problem, setProblem] = useState<string | null>(last?.problem ?? null);
  const [searching, setSearching] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    setSearching(true);
    setProblem(null);
    try {
      const found = await api<{ images: WebImage[]; problem: string | null }>("GET", `/api/pictures/search?q=${encodeURIComponent(query.trim())}`);
      setImages(found.images);
      setProblem(found.problem);
      const memory = remembered.get(postId);
      if (memory) memory.search = { query: query.trim(), images: found.images, problem: found.problem };
    } catch (caught) {
      setProblem(message(caught));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="grid gap-3">
      <form onSubmit={search} className="flex gap-2">
        <input
          type="search"
          aria-label="Search for pictures"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={200}
          className={inputStyles}
        />
        <Button type="submit" variant="quiet" icon="search" disabled={searching || query.trim().length < 2}>
          {searching ? "Searching…" : "Search"}
        </Button>
      </form>
      {problem && (
        <Notice tone="warning">
          {problem}{" "}
          {/key/i.test(problem) && (
            <a href="/settings/ai#web-search" className={textLinkStyles}>
              Open settings
            </a>
          )}
        </Notice>
      )}
      {images && images.length === 0 && !problem && <p className="text-sm text-muted">No pictures found. Try other words.</p>}
      {images && images.length > 0 && (
        <>
          <Grid pictures={images} busy={busy} onPick={onPick} />
          <p className="text-xs text-muted">
            These belong to their owners. Only use a picture you&apos;re allowed to share, such as your own or one marked free to use.
          </p>
        </>
      )}
    </div>
  );
}

function PasteLink({ busy, onUse }: { busy: boolean; onUse: (url: string) => void }) {
  const [url, setUrl] = useState("");
  const valid = /^https:\/\/\S+$/i.test(url.trim());
  return (
    <form onSubmit={(event) => (event.preventDefault(), onUse(url.trim()))} className="grid gap-3">
      <div className="flex gap-2">
        <input
          type="url"
          aria-label="Picture link"
          placeholder="https://… (right-click a picture, then Copy image address)"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          className={inputStyles}
        />
        <Button type="submit" variant="quiet" disabled={busy || !valid}>
          {busy ? "Checking…" : "Use"}
        </Button>
      </div>
      {valid && (
        <img src={previewOf(url.trim())} alt="Preview of the linked picture" className="max-h-40 w-auto rounded-lg border border-line" />
      )}
    </form>
  );
}

function Upload({ busy, onFile }: { busy: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onFile(file);
    event.target.value = "";
  };
  return (
    <div
      onDragOver={(event) => (event.preventDefault(), setDragging(true))}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}
      className={`grid justify-items-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center text-sm ${
        dragging ? "border-accent bg-accent-soft/50" : "border-line"
      }`}
    >
      <Icon name="image" className="size-7 text-muted" />
      <p>
        Drop a screenshot or photo here, or{" "}
        <button type="button" className={textLinkStyles} onClick={() => input.current?.click()} disabled={busy}>
          choose a file
        </button>
        .
      </p>
      <p className="text-xs text-muted">JPEG, PNG or WebP, at least 500 × 250. It&apos;s kept only until the post is published.</p>
      {busy && <p className="text-muted">Uploading…</p>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={pick} />
    </div>
  );
}
