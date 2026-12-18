"use client";

import { usePathname } from "next/navigation";
import { Tabs } from "@/components/ui";
import type { IconName } from "@/components/icons";

const tabs: { href: string; label: string; icon: IconName }[] = [
  { href: "/settings/style", label: "Writing style", icon: "pen" },
  { href: "/settings/ai", label: "AI keys", icon: "key" },
  { href: "/settings/accounts", label: "Social accounts", icon: "share" },
  { href: "/settings/notifications", label: "Notifications", icon: "bell" },
];

export function SettingsTabs() {
  const pathname = usePathname();
  return <Tabs label="Settings" tabs={tabs.map((tab) => ({ ...tab, active: pathname === tab.href }))} />;
}
