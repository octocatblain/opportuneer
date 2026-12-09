import { JobsView, jobsMetadata } from "@/views/jobs";

export const dynamic = "force-dynamic";
export const generateMetadata = jobsMetadata;

export default function Page({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  return <JobsView ws="app" searchParams={searchParams} />;
}
