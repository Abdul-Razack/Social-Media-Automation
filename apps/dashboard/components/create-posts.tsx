"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button, inputStyles, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Topic } from "@/lib/server";
import { uploadable } from "@/components/picture-panel";

/** How a post should sound. Each one is sent to the AI as plain instructions. */
const STYLES = [
  { id: "auto", name: "Auto", note: "" },
  { id: "story", name: "Story", note: "Tell it as a short story: the problem, what was built, and the result." },
  { id: "tips", name: "Tips", note: "Share 3 practical tips or lessons from it, as a short list." },
  { id: "feature", name: "One feature", note: "Focus on one feature: what it does and why it matters." },
  { id: "launch", name: "Launch", note: "Announce it like a launch: what's new, and who it's for." },
  { id: "question", name: "Question", note: "End with a question that invites people to comment." },
  { id: "short", name: "Short", note: "Keep it short: 3 to 4 sentences." },
] as const;
type StyleId = (typeof STYLES)[number]["id"];

const KINDS: Record<string, string> = {
  readme: "Project",
  release: "Release",
  pull_request: "Code change",
  commits: "Week of work",
  article: "Article",
};

type Where = "sources" | "web";
/** Found for the user, picked from the web, their own upload, or the quote card alone. */
type PictureMode = "auto" | "web" | "own" | "none";
interface Plan {
  key: number;
  itemId: string;
  where: Where;
  style: StyleId;
  extra: string;
  picture: PictureMode;
  /** The uploaded file's name on the server, and a preview shown from the user's own computer. */
  upload: { file: string; preview: string } | null;
  /** A picture on the web: only the link is kept, and it's fetched when the card is drawn. */
  link: string | null;
  /** The address shown in the browser frame, for a website screenshot. */
  label: string | null;
  fill: boolean;
}

interface WebImage {
  url: string;
  title: string;
  page: string | null;
  /** Its description or address has the words searched for. */
  matches?: boolean;
}
interface WebResult {
  url: string;
  title: string;
  site: string;
  snippet: string;
  publishedAt: string | null;
  kind: "page" | "repo";
}

const STARTING_POSTS = 3;
const plan = (key: number, itemId: string): Plan => ({
  key, itemId, where: itemId ? "sources" : "web", style: "auto", extra: "", picture: "auto", upload: null, link: null, label: null, fill: true,
});
const topicLabel = (topic: Topic) => `${KINDS[topic.kind] ?? "Item"}: ${topic.title}`;
const message = (caught: unknown, otherwise = "Something went wrong. Try again.") => (caught instanceof ApiError ? caught.message : otherwise);
const previewOf = (url: string, large = false) => `/api/pictures/preview?${large ? "size=large&" : ""}url=${encodeURIComponent(url)}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function ago(date: string | null) {
  if (!date) return null;
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} month${days < 60 ? "" : "s"} ago`;
  return `${Math.floor(days / 365)} year${days < 730 ? "" : "s"} ago`;
}

/** The steps to write new posts: where from, what each is about, and how each should sound. */
export function CreatePosts({
  sources,
  initialTopics,
  maxBatch,
  hasWebKey,
}: {
  sources: { id: string; name: string }[];
  initialTopics: Topic[];
  maxBatch: number;
  hasWebKey: boolean;
}) {
  const router = useRouter();
  const [sourceId, setSourceId] = useState("");
  const [topics, setTopics] = useState(initialTopics);
  // Counted per page, so the server and the browser give each post the same key.
  const lastKey = useRef(maxBatch);
  const newPlan = (itemId: string) => plan(++lastKey.current, itemId);
  const [plans, setPlans] = useState(() =>
    Array.from({ length: Math.min(STARTING_POSTS, maxBatch) }, (_, index) => plan(index, initialTopics[index]?.id ?? "")),
  );
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = new Set(plans.map(({ itemId }) => itemId).filter(Boolean));
  const spare = topics.filter(({ id }) => !chosen.has(id));
  const missing = plans.filter(({ itemId }) => !itemId).length;
  const uploading = plans.some(({ picture, upload, link }) => (picture === "own" && !upload) || (picture === "web" && !link));
  const update = (key: number, change: Partial<Plan>) =>
    setPlans((all) => all.map((one) => (one.key === key ? { ...one, ...change } : one)));

  async function chooseSource(id: string) {
    setSourceId(id);
    setLoading(true);
    setError(null);
    try {
      const { topics: found } = await api<{ topics: Topic[] }>("GET", `/api/posts/topics?limit=60${id ? `&sourceId=${id}` : ""}`);
      setTopics(found);
      setPlans((all) => all.map((one, index) => (one.where === "web" && one.itemId ? one : { ...one, itemId: found[index]?.id ?? "", where: found[index] ? "sources" : "web" })));
    } catch (caught) {
      setError(message(caught, "Couldn't load the topics. Try again."));
    } finally {
      setLoading(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("POST", "/api/posts", {
        chosen: plans.map(({ itemId, style, extra, picture, upload, link, label, fill }) => {
          const note = [STYLES.find(({ id }) => id === style)?.note, extra.trim() && `Make sure the post covers this: ${extra.trim()}`]
            .filter(Boolean)
            .join(" ");
          return {
            itemId,
            ...(note && { note: note.slice(0, 500) }),
            ...(picture === "none" && { picture: "none" }),
            ...(picture === "own" && upload && { picture: upload.file, pictureStyle: fill ? "full" : "window" }),
            ...(picture === "web" && link && { picture: link, pictureStyle: fill ? "full" : "window", ...(label && { pictureLabel: label }) }),
          };
        }),
      });
      router.push("/posts");
      router.refresh();
    } catch (caught) {
      setError(message(caught));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <section className="grid gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card sm:grid-cols-[1fr_auto] sm:items-end sm:p-5">
        <div className="grid gap-1.5">
          <label htmlFor="write-from" className="text-sm font-medium">
            Write from
          </label>
          <select
            id="write-from"
            value={sourceId}
            disabled={loading || busy}
            onChange={(event) => chooseSource(event.target.value)}
            className={inputStyles}
          >
            <option value="">All my sources</option>
            {sources.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-sm text-muted sm:pb-2.5" aria-live="polite">
          {loading ? "Loading…" : `${topics.length >= 60 ? "60+" : topics.length} ${topics.length === 1 ? "topic" : "topics"} ready`}
        </p>
      </section>

      <ol className={`grid gap-4 ${loading ? "opacity-60" : ""}`} aria-label="Your posts">
        {plans.map((one, index) => (
          <PostPlan
            key={one.key}
            number={index + 1}
            plan={one}
            topics={topics}
            taken={chosen}
            hasWebKey={hasWebKey}
            canRemove={plans.length > 1}
            onChange={(change) => update(one.key, change)}
            onFound={(topic) => {
              setTopics((all) => (all.some(({ id }) => id === topic.id) ? all : [topic, ...all]));
              update(one.key, { itemId: topic.id, where: "sources" });
            }}
            onRemove={() => setPlans((all) => all.filter(({ key }) => key !== one.key))}
          />
        ))}
      </ol>

      {plans.length < maxBatch && (
        <button
          type="button"
          onClick={() => setPlans((all) => [...all, newPlan(spare[0]?.id ?? "")])}
          className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line py-4 text-sm font-medium text-muted hover:border-accent hover:text-accent"
        >
          <Icon name="plus" /> Add another post
        </button>
      )}

      {error && <Notice tone="error">{error}</Notice>}

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-canvas/90 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:bg-surface/90 sm:shadow-card">
        <p className="min-w-0 flex-1 text-sm text-muted max-sm:hidden">
          {missing > 0
            ? `Choose a topic for ${missing === 1 ? "1 more post" : `${missing} more posts`}.`
            : uploading
            ? "Pick your picture, or choose another picture option."
            : `${plans.length} ${plans.length === 1 ? "post" : "posts"}, ready in about a minute. Post 1 goes out first.`}
        </p>
        <Button variant="quiet" className="max-sm:flex-1" onClick={() => router.push("/posts")}>
          Cancel
        </Button>
        <Button type="submit" icon="sparkles" className="max-sm:flex-[2]" disabled={busy || loading || plans.length === 0 || missing > 0 || uploading}>
          {busy ? "Starting…" : `Write ${plans.length === 1 ? "1 post" : `${plans.length} posts`}`}
        </Button>
      </div>
    </form>
  );
}

function PostPlan({
  number,
  plan: one,
  topics,
  taken,
  hasWebKey,
  canRemove,
  onChange,
  onFound,
  onRemove,
}: {
  number: number;
  plan: Plan;
  topics: Topic[];
  taken: Set<string>;
  hasWebKey: boolean;
  canRemove: boolean;
  onChange: (change: Partial<Plan>) => void;
  onFound: (topic: Topic) => void;
  onRemove: () => void;
}) {
  const topic = topics.find(({ id }) => id === one.itemId);
  const id = `post-${one.key}`;
  const [findingPicture, setFindingPicture] = useState(false);
  return (
    <li className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">{number}</span>
        <h2 className="min-w-0 flex-1 truncate font-semibold">{topic ? topic.title : `Post ${number}`}</h2>
        {canRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove post ${number}`}
            title="Remove"
            className="grid size-8 place-items-center rounded-md text-muted hover:bg-subtle hover:text-danger"
          >
            <Icon name="trash" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 p-4 sm:grid-cols-[minmax(0,1fr)_13rem] sm:p-5">
        <div className="grid min-w-0 content-start gap-5">
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span id={`${id}-about`} className="text-sm font-medium">
                About
              </span>
              <div role="tablist" aria-labelledby={`${id}-about`} className="inline-flex rounded-full border border-line bg-canvas p-0.5 text-xs">
                {(
                  [
                    ["sources", "My sources", "sources"],
                    ["web", "Search the internet", "globe"],
                  ] as const
                ).map(([where, name, icon]) => (
                  <button
                    key={where}
                    type="button"
                    role="tab"
                    aria-selected={one.where === where}
                    onClick={() => onChange({ where })}
                    className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                      one.where === where ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"
                    }`}
                  >
                    <Icon name={icon} className="size-3.5" /> {name}
                  </button>
                ))}
              </div>
            </div>

            {one.where === "sources" ? (
              topics.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-muted">
                  Everything from your sources is used.{" "}
                  <button type="button" onClick={() => onChange({ where: "web" })} className="font-medium text-accent hover:underline">
                    Find a topic on the internet
                  </button>
                </p>
              ) : (
                <>
                  <select
                    aria-labelledby={`${id}-about`}
                    value={one.itemId}
                    onChange={(event) => onChange({ itemId: event.target.value })}
                    className={inputStyles}
                  >
                    {!one.itemId && (
                      <option value="" disabled>
                        Choose a topic
                      </option>
                    )}
                    {topics.map((option) => (
                      <option key={option.id} value={option.id} disabled={option.id !== one.itemId && taken.has(option.id)}>
                        {topicLabel(option)}
                      </option>
                    ))}
                  </select>
                  {topic && (
                    <a href={topic.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-xs text-muted hover:text-ink">
                      <Icon name="link" className="size-3 shrink-0" />
                      <span className="truncate">
                        {KINDS[topic.kind] ?? "Item"} from {topic.sourceName}
                      </span>
                    </a>
                  )}
                </>
              )
            ) : (
              <WebTopic hasWebKey={hasWebKey} taken={taken} onFound={onFound} />
            )}
          </div>

          <div className="grid gap-2">
            <span id={`${id}-style`} className="text-sm font-medium">
              Style
            </span>
            <div role="radiogroup" aria-labelledby={`${id}-style`} className="flex flex-wrap gap-1.5">
              {STYLES.map((style) => {
                const on = one.style === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    title={style.note || "The AI picks what fits the topic"}
                    onClick={() => onChange({ style: style.id })}
                    className={`rounded-full border px-2.5 py-1 text-sm font-medium ${
                      on ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:border-ink/30 hover:text-ink"
                    }`}
                  >
                    {style.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2">
            <label htmlFor={`${id}-extra`} className="text-sm font-medium">
              What should it say? <span className="font-normal text-muted">(optional)</span>
            </label>
            <textarea
              id={`${id}-extra`}
              value={one.extra}
              onChange={(event) => onChange({ extra: event.target.value })}
              placeholder={"Your points, in your words. For example:\n- It took 2 weeks to build\n- It's free and open source"}
              maxLength={400}
              rows={3}
              className={`${inputStyles} min-h-24 resize-y py-2 leading-relaxed`}
            />
          </div>
        </div>

        <PictureChoice id={id} plan={one} onChange={onChange} onFindOnWeb={() => setFindingPicture(true)} />
      </div>
      {findingPicture && (
        <WebPictures
          topic={topic}
          picked={one.link}
          onPick={(link, { label, fill } = {}) => {
            onChange({ picture: "web", link, label: label ?? null, ...(fill !== undefined && { fill }) });
            setFindingPicture(false);
          }}
          onClose={() => setFindingPicture(false)}
        />
      )}
    </li>
  );
}

/** The picture on the card: one found from the topic, the user's own photo, or none. */
function PictureChoice({
  id,
  plan: one,
  onChange,
  onFindOnWeb,
}: {
  id: string;
  plan: Plan;
  onChange: (change: Partial<Plan>) => void;
  onFindOnWeb: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState(false);
  const big = one.picture === "own" && one.upload ? one.upload.preview : one.picture === "web" && one.link ? previewOf(one.link, true) : null;

  async function send(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setProblem("Use a JPEG, PNG or WebP picture.");
    setSending(true);
    setProblem(null);
    try {
      const body = await uploadable(file);
      const response = await fetch("/api/pictures/upload", { method: "POST", headers: { "content-type": body.type || "image/jpeg" }, body });
      const answer = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(answer?.message ?? "That picture couldn't be used.");
      if (one.upload) URL.revokeObjectURL(one.upload.preview);
      onChange({ picture: "own", upload: { file: answer.picture, preview: URL.createObjectURL(body) } });
    } catch (caught) {
      setProblem(message(caught, "That picture couldn't be used."));
    } finally {
      setSending(false);
    }
  }

  const choose = (picture: PictureMode) => {
    onChange({ picture });
    if (picture === "own" && !one.upload) input.current?.click();
    if (picture === "web" && !one.link) onFindOnWeb();
  };

  return (
    <div className="grid w-full content-start gap-2 max-sm:max-w-56">
      <span id={`${id}-picture`} className="text-sm font-medium">
        Picture
      </span>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          void send(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void send(event.dataTransfer.files[0]);
        }}
        className={`relative aspect-square w-full overflow-hidden rounded-xl border ${
          dragging ? "border-accent bg-accent-soft" : "border-line bg-canvas"
        }`}
      >
        {one.picture === "own" && one.upload ? (
          <>
            <button type="button" onClick={() => setViewing(true)} title="See it bigger" className="size-full cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element -- a preview from the user's own computer */}
              <img src={one.upload.preview} alt="Your photo" className={`size-full ${one.fill ? "object-cover" : "object-contain p-3"}`} />
            </button>
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="absolute right-2 bottom-2 rounded-md bg-black/65 px-2 py-1 text-xs font-medium text-white hover:bg-black/80"
            >
              Replace
            </button>
          </>
        ) : one.picture === "web" && one.link ? (
          <>
            <button type="button" onClick={() => setViewing(true)} title="See it bigger" className="size-full cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element -- a small preview made by our server */}
              <img src={previewOf(one.link)} alt="The picture you picked" className={`size-full ${one.fill ? "object-cover" : "object-contain p-3"}`} />
            </button>
            <button
              type="button"
              onClick={onFindOnWeb}
              className="absolute right-2 bottom-2 rounded-md bg-black/65 px-2 py-1 text-xs font-medium text-white hover:bg-black/80"
            >
              Change
            </button>
          </>
        ) : one.picture === "web" ? (
          <button
            type="button"
            onClick={onFindOnWeb}
            className="grid size-full place-content-center justify-items-center gap-2 p-4 text-center text-sm text-muted hover:text-ink"
          >
            <Icon name="search" className="size-6" />
            Pick from the topic or the web
          </button>
        ) : one.picture === "own" ? (
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={sending}
            className="grid size-full place-content-center justify-items-center gap-2 p-4 text-center text-sm text-muted hover:text-ink"
          >
            <Icon name="image" className="size-6" />
            {sending ? "Uploading…" : "Drop a photo here, or click to choose"}
          </button>
        ) : one.picture === "none" ? (
          <div className="grid size-full content-center gap-2 bg-subtle p-5">
            <span className="font-serif text-4xl leading-none text-accent">&ldquo;</span>
            <span className="text-sm font-semibold">Just the words, on a quote card</span>
          </div>
        ) : (
          <div className="grid size-full place-content-center justify-items-center gap-2 p-4 text-center">
            <Icon name="sparkles" className="size-6 text-accent" />
            <span className="text-sm font-medium">Picked for you</span>
            <span className="text-xs text-muted">The topic&apos;s own picture, or a screenshot of its website. You can change it on the draft.</span>
          </div>
        )}
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-picture`} className="grid grid-cols-4 gap-0.5 rounded-lg border border-line bg-canvas p-0.5 text-xs">
        {(
          [
            ["auto", "Auto"],
            ["web", "Pick"],
            ["own", "Upload"],
            ["none", "None"],
          ] as const
        ).map(([mode, name]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={one.picture === mode}
            onClick={() => choose(mode)}
            className={`rounded-md px-1 py-1 font-medium ${one.picture === mode ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}
          >
            {name}
          </button>
        ))}
      </div>
      {((one.picture === "own" && one.upload) || (one.picture === "web" && one.link)) && (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={one.fill} onChange={(event) => onChange({ fill: event.target.checked })} className="accent-[var(--accent)]" />
          Fill the whole card
        </label>
      )}
      {problem && <p className="text-xs text-danger">{problem}</p>}
      {viewing && big && (
        <PictureViewer src={big} title={one.picture === "own" ? "Your photo" : "The picture you picked"} onClose={() => setViewing(false)}>
          <Button
            variant="quiet"
            onClick={() => {
              setViewing(false);
              if (one.picture === "own") input.current?.click();
              else onFindOnWeb();
            }}
          >
            {one.picture === "own" ? "Replace" : "Change"}
          </Button>
        </PictureViewer>
      )}
    </div>
  );
}

/** A picture shown large, over the page. Closes with Esc, a click outside it, or Close. */
function PictureViewer({ src, title, onClose, children }: { src: string; title: string; onClose: () => void; children?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current?.close()}
      className="m-auto w-[min(64rem,calc(100%-2rem))] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-lift backdrop:bg-black/75"
    >
      <div className="relative grid min-h-64 place-items-center bg-black">
        {state !== "ready" && (
          <p className="absolute text-sm text-white/70">{state === "loading" ? "Loading the picture…" : "This picture can't be shown."}</p>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element -- a preview made by our server, or from the user's own computer */}
        <img
          src={src}
          alt={title}
          onLoad={() => setState("ready")}
          onError={() => setState("failed")}
          className="max-h-[75vh] w-auto max-w-full object-contain"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{title}</p>
        {children}
        <Button variant="quiet" onClick={() => dialog.current?.close()}>
          Close
        </Button>
      </div>
    </dialog>
  );
}

/** Words to search pictures with: a project's name in plain words, or an article's title. */
function searchWords(topic: Topic | undefined) {
  if (!topic) return "";
  if (topic.kind !== "readme") return topic.title.slice(0, 80);
  const name = topic.title.replace(/^About\s+/i, "").split("/").pop() ?? topic.title;
  return name.replace(/[-_.]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

/** Ideas cost an AI call, so each topic asks once per visit to the page. */
const ideasAsked = new Map<string, Promise<string[]>>();

interface TopicPictures {
  pictures: { url: string; alt?: string }[];
  website: string | null;
}

/**
 * Pictures to choose from: the topic's own first, as they're the most accurate, then the web,
 * or a link pasted in. Previews come through our server.
 */
function WebPictures({
  topic,
  picked,
  onPick,
  onClose,
}: {
  topic: Topic | undefined;
  picked: string | null;
  onPick: (picture: string, options?: { label?: string; fill?: boolean }) => void;
  onClose: () => void;
}) {
  const [own, setOwn] = useState<TopicPictures | null>(null);
  const [shooting, setShooting] = useState(false);
  const [query, setQuery] = useState(searchWords(topic));
  const [images, setImages] = useState<WebImage[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [pasted, setPasted] = useState("");
  const [checking, setChecking] = useState(false);
  const [looking, setLooking] = useState<WebImage | null>(null);
  const [ideas, setIdeas] = useState<string[] | null>(null);
  const [searched, setSearched] = useState("");
  // Pictures that wouldn't load are hidden through state: removing them from the page behind React's back breaks the next render.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!topic) return;
    api<TopicPictures>("GET", `/api/posts/topics/${topic.id}/pictures`).then(setOwn, () => setOwn({ pictures: [], website: null }));
    let asking = ideasAsked.get(topic.id);
    if (!asking) {
      asking = api<{ ideas: string[] }>("GET", `/api/posts/topics/${topic.id}/picture-ideas`).then(({ ideas: found }) => found, () => []);
      ideasAsked.set(topic.id, asking);
    }
    void asking.then(setIdeas);
  }, [topic]);

  async function screenshot() {
    if (!topic) return;
    setShooting(true);
    setProblem(null);
    try {
      const shot = await api<{ picture: string; label: string }>("POST", `/api/posts/topics/${topic.id}/screenshot`);
      onPick(shot.picture, { label: shot.label, fill: false });
    } catch (caught) {
      setProblem(message(caught));
    } finally {
      setShooting(false);
    }
  }

  async function search(words = query) {
    if (words.trim().length < 2) return setProblem("Type at least 2 letters.");
    setQuery(words);
    setSearching(true);
    setProblem(null);
    try {
      const found = await api<{ images: WebImage[]; problem: string | null }>("GET", `/api/pictures/search?q=${encodeURIComponent(words.trim())}`);
      setImages(found.images);
      setSearched(words.trim());
      setProblem(found.problem);
    } catch (caught) {
      setProblem(message(caught));
    } finally {
      setSearching(false);
    }
  }

  async function usePasted() {
    const link = pasted.trim();
    if (!/^https:\/\/\S+$/i.test(link)) return setProblem("Paste a picture link that starts with https://");
    setChecking(true);
    setProblem(null);
    const response = await fetch(previewOf(link)).catch(() => null);
    setChecking(false);
    if (!response?.ok) return setProblem("That link isn't a picture we can use. Right-click a picture, then choose Copy image address.");
    onPick(link);
  }

  const enter = (run: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    run();
  };
  const grid = (list: WebImage[], label: string) => (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5" aria-label={label}>
      {list.filter(({ url }) => !broken.has(url)).map((image) => (
        <li key={image.url}>
          <button
            type="button"
            onClick={() => setLooking(image)}
            title={`${image.title || "Picture"} (click to see it bigger)`}
            className={`block aspect-[4/3] w-full overflow-hidden rounded-lg border-2 bg-subtle hover:border-accent ${
              picked === image.url ? "border-accent" : "border-transparent"
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a small preview made by our server */}
            <img
              src={previewOf(image.url)}
              alt={image.title}
              loading="lazy"
              className="size-full object-cover"
              onError={() => setBroken((all) => new Set(all).add(image.url))}
            />
          </button>
        </li>
      ))}
    </ul>
  );
  const ownPictures = (own?.pictures ?? []).map(({ url, alt }) => ({ url, title: alt ?? "", page: topic?.url ?? null }));

  return (
    <div className="grid gap-5 border-t border-line bg-canvas/60 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <p className="flex-1 font-medium">Pick a picture</p>
        <Button size="sm" variant="ghost" icon="close" onClick={onClose}>
          Close
        </Button>
      </div>

      {topic && (
        <section className="grid gap-2" aria-label="From this topic">
          <p className="text-sm font-medium">
            From this topic <span className="font-normal text-muted">(the most accurate)</span>
          </p>
          {!own ? (
            <p className="text-sm text-muted">Looking…</p>
          ) : (
            <>
              {own.website && (
                <Button variant="quiet" icon="globe" disabled={shooting} onClick={screenshot} className="justify-self-start">
                  {shooting ? "Taking a screenshot… (about 10 seconds)" : `Take a screenshot of ${new URL(own.website).hostname}`}
                </Button>
              )}
              {ownPictures.length > 0 && grid(ownPictures, "Pictures from this topic")}
              {!own.website && ownPictures.length === 0 && (
                <p className="text-sm text-muted">This topic has no pictures or website of its own. Search the web below, or upload your own.</p>
              )}
            </>
          )}
        </section>
      )}

      <section className="grid gap-2" aria-label="From the web">
        <p className="text-sm font-medium">From the web</p>
        <div className="flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={enter(() => void search())}
            aria-label="Search for pictures"
            placeholder="What should the picture show?"
            maxLength={200}
            autoComplete="off"
            className={inputStyles}
          />
          <Button variant="quiet" icon="search" disabled={searching} onClick={() => search()}>
            {searching ? "Searching…" : "Search"}
          </Button>
        </div>
        {topic && ideas === null && <p className="text-xs text-muted">Thinking of searches for this topic…</p>}
        {ideas && ideas.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="flex items-center gap-1 text-xs text-muted">
              <Icon name="sparkles" className="size-3.5 text-accent" /> Ideas:
            </span>
            {ideas.map((idea) => (
              <button
                key={idea}
                type="button"
                disabled={searching}
                onClick={() => search(idea)}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium hover:border-accent hover:text-accent ${
                  searched === idea ? "border-accent text-accent" : "border-line"
                }`}
              >
                {idea}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted">
          Describe what the picture should show, like &ldquo;online clothing store on a laptop&rdquo;. Your own project&apos;s name finds
          nothing, as the web doesn&apos;t know it yet.
        </p>
        {problem && (
          <Notice tone="warning">
            {problem}
            {/key/i.test(problem) && (
              <>
                {" "}
                <a href="/settings/ai#web-search" className="font-medium underline">
                  Add a key
                </a>
              </>
            )}
          </Notice>
        )}
        {images && images.length > 0 && !images.some(({ matches }) => matches) && (
          <Notice tone="info">
            None of these are pictures of &ldquo;{searched}&rdquo;. The web doesn&apos;t seem to know it, so these only look alike.
            {ideas && ideas.length > 0 ? " Try one of the ideas above." : " Try describing what the picture should show."}
          </Notice>
        )}
        {images &&
          (images.length === 0
            ? !problem && <p className="text-sm text-muted">No pictures found. Try other words.</p>
            : grid(images, "Pictures from the web"))}
        <div className="flex gap-2 pt-1">
          <input
            type="url"
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
            onKeyDown={enter(() => void usePasted())}
            aria-label="Picture link"
            placeholder="Or paste a picture link: right-click a picture, then Copy image address"
            autoComplete="off"
            className={inputStyles}
          />
          <Button variant="quiet" disabled={checking || !pasted.trim()} onClick={usePasted}>
            {checking ? "Checking…" : "Use"}
          </Button>
        </div>
      </section>

      <p className="text-xs text-muted">Click a picture to see it bigger. Only use one you&apos;re allowed to share: pictures on the web belong to their owners.</p>
      {looking && (
        <PictureViewer src={previewOf(looking.url, true)} title={looking.title || "Picture"} onClose={() => setLooking(null)}>
          {looking.page && URL.canParse(looking.page) && (
            <a href={looking.page} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm text-muted hover:text-ink">
              <Icon name="external" className="size-3.5" /> {new URL(looking.page).hostname}
            </a>
          )}
          <Button icon="check" onClick={() => onPick(looking.url)}>
            Use this picture
          </Button>
        </PictureViewer>
      )}
    </div>
  );
}

/** Finds something on the internet, and adds the one picked to the user's sources as this post's topic. */
function WebTopic({ hasWebKey, taken, onFound }: { hasWebKey: boolean; taken: Set<string>; onFound: (topic: Topic) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<WebResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const places = ["hackernews", "devto", "github", ...(hasWebKey ? ["web"] : [])];

  async function search() {
    if (query.trim().length < 2) return setProblem("Type at least 2 letters.");
    setSearching(true);
    setProblem(null);
    try {
      const params = new URLSearchParams({ q: query.trim(), places: places.join(","), newest: "1" });
      const found = await api<{ results: WebResult[] }>("GET", `/api/find?${params}`);
      setResults(found.results.slice(0, 8));
    } catch (caught) {
      setProblem(message(caught));
    } finally {
      setSearching(false);
    }
  }

  async function use(result: WebResult) {
    setAdding(result.url);
    setProblem(null);
    try {
      const { source } = await api<{ source: { id: string; existed?: boolean } }>("POST", "/api/find/use", { url: result.url, kind: result.kind });
      // A new source is read straight away, but give it a moment if it isn't done.
      for (let tries = 0; tries < 4; tries++) {
        const { topics } = await api<{ topics: Topic[] }>("GET", `/api/posts/topics?limit=10&sourceId=${source.id}`);
        const fresh = topics.find(({ id }) => !taken.has(id));
        if (fresh) return onFound(fresh);
        if (source.existed || tries === 3) break;
        await wait(1500);
      }
      setProblem(source.existed ? "You've already written about this one. Pick another result." : "There isn't enough to write about on that page. Pick another result.");
    } catch (caught) {
      setProblem(message(caught));
    } finally {
      setAdding(null);
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void search();
            }
          }}
          placeholder="What's it about? For example: AI tools for developers"
          aria-label="Search the internet"
          maxLength={200}
          autoComplete="off"
          className={inputStyles}
        />
        <Button variant="quiet" icon="search" disabled={searching} onClick={search}>
          {searching ? "Searching…" : "Search"}
        </Button>
      </div>
      <p className="text-xs text-muted">
        Newest first, from tech news, developer blogs and open-source projects{hasWebKey ? ", and all websites" : ""}.
      </p>
      {problem && <Notice tone="warning">{problem}</Notice>}
      {results &&
        (results.length === 0 ? (
          <p className="text-sm text-muted">Nothing found. Try other words.</p>
        ) : (
          <ul className="grid divide-y divide-line overflow-hidden rounded-xl border border-line" aria-label="Results">
            {results.map((result) => (
              <li key={result.url} className="flex items-center gap-3 px-3 py-2.5">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <a
                    href={result.url}
                    target="_blank"
                    rel="noreferrer"
                    className="line-clamp-2 text-sm leading-snug font-medium hover:text-accent hover:underline"
                  >
                    {result.title}
                  </a>
                  <span className="truncate text-xs text-muted">
                    {[result.site, ago(result.publishedAt)].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <Button size="sm" variant="quiet" disabled={adding !== null} onClick={() => use(result)}>
                  {adding === result.url ? "Adding…" : "Use"}
                </Button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
