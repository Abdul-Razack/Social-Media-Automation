import { createDraft, UnreadableReplyError } from "@social/content";
import { SourceError } from "@social/sources";
import type { DraftSetup } from "./draft-settings.ts";
import { toCard, type PostStore } from "./posts.ts";
import type { PreferenceStore } from "./preferences.ts";
import type { SourceSetup } from "./source-settings.ts";
import { AllConnectionsFailedError, NoAiConnectionError, type Writer } from "./writer.ts";

const TOO_LITTLE = "There's too little text at that link to write about.";

/** Turns an empty post into a finished draft: text first, then the picture and video. */
export function createDraftWriter(options: {
  store: PostStore;
  preferences: PreferenceStore;
  writer: Writer;
  read: SourceSetup["read"];
  readTimeoutMs: number;
  setup: DraftSetup;
}) {
  const { store, setup } = options;
  type Post = NonNullable<Awaited<ReturnType<PostStore["find"]>>>;
  type Source = NonNullable<Post["source"]>;

  /** Many feeds only carry a title and a link, so this opens the article itself. Null if there's too little. */
  async function readItem(userId: string, itemId: string): Promise<Source | null> {
    const item = await store.findItem(userId, itemId);
    if (!item) return null;
    let { text } = item;
    if (text.length < setup.limits.minSourceLength && item.kind === "article") {
      try {
        const page = await options.read(
          "page",
          { address: item.url, maxAgeDays: 0 },
          { signal: AbortSignal.timeout(options.readTimeoutMs) },
        );
        text = page.items[0]?.text ?? text;
        if (text.length >= setup.limits.minSourceLength) await store.saveItemText(userId, itemId, text);
      } catch (error) {
        if (!(error instanceof SourceError)) throw error;
      }
    }
    if (text.length < setup.limits.minSourceLength) return null;
    return {
      kind: item.kind, title: item.title, text, url: item.url,
      publishedAt: item.publishedAt?.toISOString() ?? null, mine: item.mine,
      ...(item.private && { private: true }),
    };
  }

  async function findSource(userId: string, post: Post) {
    // A rewrite uses the same text as before, even if the source is gone.
    if (post.source) return post.source;
    let current: Post | null = post;
    for (let tries = 0; current?.itemId && tries < setup.limits.pickTries; tries++) {
      const source = await readItem(userId, current.itemId);
      if (source || !current.autoPicked) return source;
      current = await store.swapItem(userId, current);
    }
    return null;
  }

  async function writePost(userId: string, post: Post) {
    const source = await findSource(userId, post);
    if (!source) {
      return store.saveFailure(
        userId, post.id, post.autoPicked ? "We couldn't find an item with enough text to write about." : TOO_LITTLE,
      );
    }
    const { values } = await options.preferences.get(userId);
    let writtenBy = "";
    const draft = await createDraft(
      async (request) => {
        // A model that hangs is left sooner, as the fast one or the next key usually answers in seconds.
        const result = await options.writer.write(userId, request, { attemptTimeoutMs: 30_000 });
        writtenBy = `${result.label} (${result.model})`;
        return result.text;
      },
      {
        material: { ...source, publishedAt: source.publishedAt ? new Date(source.publishedAt) : null },
        preferences: values,
        settings: setup.content,
        note: post.note ?? undefined,
        now: new Date(),
      },
    );
    const card = { ...values.card, text: draft.cardText };
    await store.saveDraft(userId, post.id, draft, { source, card, writtenBy });
    // Made ahead of time, so they're there when the user looks. They can also be made later.
    await Promise.all([setup.media.card(toCard(card)), setup.media.video(toCard(card))]).catch((error) =>
      console.error("Could not make the card or video:", (error as Error).message),
    );
  }

  return async (userId: string, postId: string) => {
    const post = await store.find(userId, postId);
    if (!post || post.writing !== "writing") return;
    try {
      await writePost(userId, post);
    } catch (error) {
      const isOurs =
        error instanceof NoAiConnectionError ||
        error instanceof AllConnectionsFailedError ||
        error instanceof UnreadableReplyError;
      // Never leave a draft waiting forever, whatever went wrong.
      await store.saveFailure(userId, postId, isOurs ? error.message : "Something went wrong on our side. Try again.");
      if (!isOurs) throw error;
    }
  };
}

export type DraftWriter = ReturnType<typeof createDraftWriter>;
