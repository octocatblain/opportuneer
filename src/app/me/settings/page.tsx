import { SettingsView, settingsMetadata } from "@/views/settings";

export const dynamic = "force-dynamic";
export const metadata = settingsMetadata;

export default function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; tab?: string }> }) {
  return <SettingsView ws="me" searchParams={searchParams} />;
}
