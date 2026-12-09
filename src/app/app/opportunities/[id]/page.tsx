import { OpportunityView, opportunityMetadata } from "@/views/opportunity";

export const dynamic = "force-dynamic";
export const generateMetadata = opportunityMetadata;

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  return <OpportunityView ws="app" params={params} searchParams={searchParams} />;
}
