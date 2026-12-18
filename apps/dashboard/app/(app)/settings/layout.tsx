import type { ReactNode } from "react";
import { SettingsTabs } from "@/components/settings-tabs";
import { PageHeader } from "@/components/ui";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="Settings" description="How your posts sound, what writes them, and where they go." />
      <div className="grid gap-6">
        <SettingsTabs />
        {children}
      </div>
    </>
  );
}
