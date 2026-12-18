import Link from "next/link";
import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ComponentProps,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import { Icon, type IconName } from "@/components/icons";

const buttonStyles = {
  primary: "bg-accent text-on-accent shadow-card hover:bg-accent-strong",
  quiet: "border border-line bg-surface text-ink shadow-card hover:bg-subtle",
  ghost: "text-muted hover:bg-subtle hover:text-ink",
  danger: "bg-danger text-white shadow-card hover:opacity-90",
};
const buttonSizes = { md: "min-h-10 px-4 text-sm", sm: "min-h-8 px-3 text-sm" };

type ButtonLook = { variant?: keyof typeof buttonStyles; size?: keyof typeof buttonSizes; icon?: IconName };

const buttonClass = ({ variant = "primary", size = "md" }: ButtonLook, className = "") =>
  `inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-55 ${buttonSizes[size]} ${buttonStyles[variant]} ${className}`;

export function Button({
  variant,
  size,
  icon,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & ButtonLook) {
  return (
    <button type="button" {...props} className={buttonClass({ variant, size }, className)}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** A link that looks like a button. */
export function ButtonLink({
  variant,
  size,
  icon,
  className = "",
  children,
  ...props
}: ComponentProps<typeof Link> & ButtonLook) {
  return (
    <Link {...props} className={buttonClass({ variant, size }, className)}>
      {icon && <Icon name={icon} />}
      {children}
    </Link>
  );
}

/** An outside link that looks like a button. */
export function ButtonAnchor({
  variant,
  size,
  icon,
  className = "",
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & ButtonLook) {
  return (
    <a {...props} className={buttonClass({ variant, size }, className)}>
      {icon && <Icon name={icon} />}
      {children}
    </a>
  );
}

/** Small text buttons inside cards and lists. */
export const actionStyles =
  "inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted hover:bg-subtle hover:text-ink disabled:pointer-events-none disabled:opacity-55";
export const textLinkStyles = "font-medium text-accent hover:underline underline-offset-4";

export const inputStyles =
  "min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink shadow-card placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15";

export const dialogStyles =
  "m-auto w-[min(30rem,calc(100%-2rem))] rounded-2xl border border-line bg-surface p-6 text-ink shadow-lift";

export function Field({
  label,
  hint,
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; id: string; hint?: string }) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={inputStyles}
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextArea({
  label,
  hint,
  id,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; id: string; hint?: string }) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        name={id}
        rows={3}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`${inputStyles} py-2 leading-relaxed`}
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

const noticeStyles = {
  error: { box: "border-danger/25 bg-danger-soft text-danger", icon: "alert" },
  warning: { box: "border-warning/25 bg-warning-soft text-warning", icon: "alert" },
  success: { box: "border-success/25 bg-success-soft text-success", icon: "check" },
  info: { box: "border-accent/20 bg-accent-soft text-ink", icon: "info" },
} as const;

export function Notice({
  tone,
  children,
  action,
}: {
  tone: keyof typeof noticeStyles;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { box, icon } = noticeStyles[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm ${box}`}
    >
      <Icon name={icon} className="mt-0.5 size-4" />
      <div className="min-w-0 flex-1 break-words [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4">{children}</div>
      {action}
    </div>
  );
}

const badgeStyles = {
  neutral: "bg-subtle text-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

export type BadgeTone = keyof typeof badgeStyles;

export function Badge({ tone = "neutral", dot = false, children }: { tone?: BadgeTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${badgeStyles[tone]}`}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Card({
  title,
  description,
  action,
  icon,
  id,
  className = "",
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  id?: string;
  className?: string;
  children?: ReactNode;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`grid min-w-0 content-start gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6 ${className}`}
    >
      {(title || action) && (
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          {icon && (
            <span className="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent">
              <Icon name={icon} className="size-[1.1rem]" />
            </span>
          )}
          <div className="grid min-w-0 flex-1 basis-56 gap-1">
            {title && (
              <h2 id={headingId} className="text-base font-semibold">
                {title}
              </h2>
            )}
            {description && <p className="text-sm text-muted">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
      <div className="grid min-w-0 flex-1 basis-80 gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.7rem]">{title}</h1>
        {description && <p className="max-w-2xl text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: IconName;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-3 rounded-2xl border border-dashed border-line bg-surface/60 px-6 py-12 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-accent-soft text-accent">
        <Icon name={icon} className="size-5" />
      </span>
      <p className="font-semibold">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

/** Tabs that are links, so each one has its own address. */
export function Tabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { href: string; label: string; active: boolean; count?: number | string; icon?: IconName }[];
}) {
  return (
    <nav aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {tabs.map(({ href, label: name, active, count, icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={active ? "page" : undefined}
          className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm whitespace-nowrap ${
            active ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {icon && <Icon name={icon} />}
          {name}
          {count !== undefined && count !== 0 && (
            <span className={`rounded-full px-1.5 text-xs font-medium ${active ? "bg-accent text-on-accent" : "bg-subtle text-muted"}`}>
              {count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function Stat({
  label,
  value,
  hint,
  href,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  href: string;
  icon: IconName;
  tone?: "neutral" | "accent" | "danger";
}) {
  const iconStyles = { neutral: "bg-subtle text-muted", accent: "bg-accent-soft text-accent", danger: "bg-danger-soft text-danger" }[tone];
  return (
    <Link
      href={href}
      className="group grid gap-3 rounded-2xl border border-line bg-surface p-5 shadow-card transition-shadow hover:shadow-lift"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-muted">{label}</span>
        <span className={`grid size-8 place-items-center rounded-lg ${iconStyles}`}>
          <Icon name={icon} />
        </span>
      </div>
      <span className="text-3xl font-semibold tracking-tight">{value}</span>
      {hint && <span className="text-xs text-muted group-hover:text-ink">{hint}</span>}
    </Link>
  );
}

/** A round picture with the first letter of a name. */
export function Avatar({ name, className = "size-9 text-sm" }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-fuchsia-500 font-semibold text-white ${className}`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
