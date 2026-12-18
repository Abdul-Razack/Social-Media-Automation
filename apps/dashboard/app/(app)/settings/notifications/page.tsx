import type { Metadata } from "next";
import Link from "next/link";
import { TelegramLink } from "@/components/review/telegram-link";
import { Badge, Card } from "@/components/ui";
import { getReview } from "@/lib/server";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const { settings, telegram } = await getReview();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card icon="message" title="Telegram" description="Get your posts in Telegram, and approve them there with one tap.">
        <TelegramLink {...telegram} />
      </Card>
      <Card
        icon="bell"
        title={
          <span className="flex items-center gap-2">
            Email <Badge tone={settings.email ? "success" : "neutral"} dot>{settings.email ? "On" : "Off"}</Badge>
          </span>
        }
        description="Reminders, alerts, and a message when your weekly posts are ready."
      >
        <p className="text-sm text-muted">
          Switch email on or off with your{" "}
          <Link href="/calendar#review" className="font-medium text-accent hover:underline">
            weekly review
          </Link>
          .
        </p>
      </Card>
    </div>
  );
}
