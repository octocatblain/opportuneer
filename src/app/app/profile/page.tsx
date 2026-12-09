import { ProfileView, profileMetadata } from "@/views/profile";

export const dynamic = "force-dynamic";
export const metadata = profileMetadata;

export default function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  return <ProfileView ws="app" searchParams={searchParams} />;
}
