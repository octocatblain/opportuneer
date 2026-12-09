import { DashboardView, dashboardMetadata } from "@/views/dashboard";

export const dynamic = "force-dynamic";
export const metadata = dashboardMetadata;

export default function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  return <DashboardView ws="app" searchParams={searchParams} />;
}
