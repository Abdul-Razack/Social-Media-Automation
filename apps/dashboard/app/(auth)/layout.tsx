import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

const points: { icon: IconName; text: string }[] = [
  { icon: "sources", text: "Reads your GitHub repos, blogs and the news you follow" },
  { icon: "sparkles", text: "Writes posts in your own voice, with a quote card and a short video" },
  { icon: "check", text: "Nothing goes out until you approve it" },
  { icon: "send", text: "Posts to LinkedIn, Facebook, Instagram and YouTube on schedule" },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-accent to-violet-800 p-12 text-white lg:flex lg:flex-col">
        <div aria-hidden className="absolute -right-24 -bottom-24 size-96 rounded-full bg-white/10" />
        <div aria-hidden className="absolute top-1/3 -left-20 size-56 rounded-full bg-white/5" />
        <p className="relative flex items-center gap-2.5 font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-white/15">
            <Icon name="sparkles" className="size-[1.1rem]" />
          </span>
          Social Automation
        </p>
        <div className="relative my-auto grid max-w-md gap-8">
          <h2 className="text-4xl leading-tight font-semibold tracking-tight">Turn your work into posts people read.</h2>
          <ul className="grid gap-4">
            {points.map(({ icon, text }) => (
              <li key={text} className="flex items-start gap-3 text-white/90">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/15">
                  <Icon name={icon} />
                </span>
                <span className="pt-1">{text}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <main className="grid place-items-center px-5 py-10">
        <div className="grid w-full max-w-sm gap-6">
          <p className="flex items-center gap-2.5 font-semibold lg:hidden">
            <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent">
              <Icon name="sparkles" className="size-[1.1rem]" />
            </span>
            Social Automation
          </p>
          {children}
        </div>
      </main>
    </div>
  );
}
