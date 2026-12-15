import { PipelineView, pipelineMetadata } from "@/views/pipeline";

export const generateMetadata = pipelineMetadata;

export default function Page({ searchParams }: { searchParams: Promise<{ track?: string; ok?: string; error?: string }> }) {
  return <PipelineView ws="app" searchParams={searchParams} />;
}
