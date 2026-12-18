import { AI_PROVIDERS } from "@social/providers/catalog";
import type { Metadata } from "next";
import { SocialAccounts } from "@/components/accounts/social-accounts";
import { Icon } from "@/components/icons";
import { AddConnection } from "@/components/keys/add-connection";
import { ConnectionList } from "@/components/keys/connection-list";
import { WriteDrafts } from "@/components/review/write-drafts";
import { PostingTimes } from "@/components/schedule/posting-times";
import { AddSource } from "@/components/sources/add-source";
import { SourceList } from "@/components/sources/source-list";
import { Button, ButtonLink, Card, textLinkStyles } from "@/components/ui";
import { getAccounts, getConnections, getOpenPosts, getSchedule, getSources, requireUser } from "@/lib/server";

export const metadata: Metadata = { title: "Get set up" };

const STEPS = [
  { id: "ai", label: "AI key", title: "Add an AI key", about: "The AI writes your drafts in your style. Gemini and Groq both have a free plan, and a second key is a backup if the first one fails." },
  { id: "sources", label: "Sources", title: "Add what to post about", about: "Your posts are written from your GitHub repos, blogs, news feeds and web pages. New items are picked up by themselves." },
  { id: "times", label: "Posting times", title: "Choose when to post", about: "Approved posts go out at these times. You can change them any time on the Calendar page." },
  { id: "accounts", label: "Social accounts", title: "Connect where posts go", about: "LinkedIn, Facebook, Instagram and YouTube. You can skip this and connect them later in Settings." },
  { id: "done", label: "Done", title: "You're ready", about: "" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const [{ step: asked }, user, keys, { sources, limits }, accounts, schedule, open] = await Promise.all([
    searchParams,
    requireUser(),
    getConnections(),
    getSources(),
    getAccounts(),
    getSchedule(),
    getOpenPosts(),
  ]);
  const done: Record<StepId, boolean> = {
    ai: keys.length > 0,
    sources: sources.length > 0,
    times: true,
    accounts: accounts.connections.length > 0,
    done: false,
  };
  const firstOpen = (["ai", "sources", "accounts"] as const).find((id) => !done[id]) ?? "done";
  const index = Math.max(STEPS.findIndex(({ id }) => id === (asked ?? firstOpen)), 0);
  const step = STEPS[index]!;
  const next = STEPS[index + 1];
  const back = STEPS[index - 1];
  const needed = step.id === "ai" || step.id === "sources";
  const ready = done.ai && done.sources;

  return (
    <>
      <ol aria-label="Setup steps" className="flex flex-wrap items-center gap-x-2 gap-y-3">
        {STEPS.map(({ id, label }, position) => {
          const current = position === index;
          const finished = id === "times" ? position < index : done[id];
          return (
            <li key={id} className="flex items-center gap-2">
              <a
                href={`/setup?step=${id}`}
                aria-current={current ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm font-medium transition-colors ${current ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}
              >
                <span
                  className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${
                    current ? "bg-accent text-on-accent" : finished ? "bg-success text-white" : "border border-line bg-surface"
                  }`}
                >
                  {finished && !current ? <Icon name="check" className="size-3.5" /> : position + 1}
                </span>
                {label}
              </a>
              {position < STEPS.length - 1 && <span aria-hidden className="hidden h-px w-6 bg-line sm:block" />}
            </li>
          );
        })}
      </ol>

      <div className="grid gap-2">
        <p className="text-sm font-medium text-accent">
          {step.id === "done" ? (ready ? `Nice work, ${user.name}` : "One more thing") : `Step ${index + 1} of ${STEPS.length - 1}`}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{step.id === "done" && !ready ? "Almost there" : step.title}</h1>
        {step.about && <p className="max-w-2xl text-muted">{step.about}</p>}
      </div>

      {step.id === "ai" && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="grid gap-6">
            {keys.length > 0 && (
              <Card icon="key" title="Your keys">
                <ConnectionList connections={keys} />
              </Card>
            )}
            <Card icon="info" title="How to get a free key">
              <ol className="grid gap-4 text-sm">
                {AI_PROVIDERS.map((provider, position) => (
                  <li key={provider.id} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{position + 1}</span>
                    <div className="grid gap-1">
                      <span className="font-medium">{provider.name}</span>
                      <span className="text-muted">
                        Sign in at{" "}
                        <a href={provider.keyUrl} target="_blank" rel="noreferrer" className={textLinkStyles}>
                          {provider.keySite}
                        </a>
                        , create a key, copy it, and paste it here.
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
          <AddConnection />
        </div>
      )}

      {step.id === "sources" && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <SourceList sources={sources} limits={limits} />
          <AddSource limits={limits} />
        </div>
      )}

      {step.id === "times" && (
        <Card icon="clock" title="Posting times" className="max-w-3xl">
          <PostingTimes key={JSON.stringify(schedule.settings)} settings={schedule.settings} maxTimes={schedule.maxTimes} timeZones={Intl.supportedValuesOf("timeZone")} />
        </Card>
      )}

      {step.id === "accounts" && <SocialAccounts gateways={accounts.gateways} connections={accounts.connections} />}

      {step.id === "done" && (
        <Card className="max-w-3xl">
          <ul className="grid gap-3 text-sm">
            {[
              { ok: done.ai, text: done.ai ? `${keys.length} AI ${keys.length === 1 ? "key" : "keys"} ready to write` : "No AI key yet" },
              { ok: done.sources, text: done.sources ? `${sources.length} ${sources.length === 1 ? "source" : "sources"} to post about` : "No sources yet" },
              { ok: done.accounts, text: done.accounts ? "Social accounts connected" : "No social account yet. Posts wait until you connect one." },
            ].map(({ ok, text }) => (
              <li key={text} className="flex items-center gap-3">
                <span className={`grid size-6 place-items-center rounded-full ${ok ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
                  <Icon name={ok ? "check" : "alert"} className="size-3.5" />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 rounded-xl bg-subtle p-4">
            <p className="font-semibold">What&apos;s next</p>
            <p className="text-sm text-muted">
              {ready
                ? "Write a few drafts now and approve the ones you like. Or turn on autopilot, and drafts are written ahead for every posting time."
                : "Drafts need an AI key and at least one source. Add what's missing, then write your first drafts."}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {ready ? (
                <WriteDrafts sources={sources} unusedItems={open.unusedItems} maxBatch={open.maxBatch} hasKey={done.ai} />
              ) : (
                <ButtonLink href={`/setup?step=${done.ai ? "sources" : "ai"}`} icon="arrowLeft">
                  {done.ai ? "Add a source" : "Add an AI key"}
                </ButtonLink>
              )}
              <ButtonLink href="/calendar#autopilot" variant="quiet" icon="bolt">
                Set up autopilot
              </ButtonLink>
              <ButtonLink href="/" variant="ghost">
                Go to Home
              </ButtonLink>
            </div>
          </div>
        </Card>
      )}

      {step.id !== "done" && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
          {back && (
            <ButtonLink href={`/setup?step=${back.id}`} variant="ghost" icon="arrowLeft">
              Back
            </ButtonLink>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {needed && !done[step.id] && <span className="text-sm text-muted">Add one to continue</span>}
            {!needed && !done[step.id] && next && (
              <ButtonLink href={`/setup?step=${next.id}`} variant="ghost">
                Skip for now
              </ButtonLink>
            )}
            {next &&
              (needed && !done[step.id] ? (
                <Button disabled>
                  Continue <Icon name="arrowRight" />
                </Button>
              ) : (
                <ButtonLink href={`/setup?step=${next.id}`}>
                  Continue <Icon name="arrowRight" />
                </ButtonLink>
              ))}
          </div>
        </div>
      )}
    </>
  );
}
