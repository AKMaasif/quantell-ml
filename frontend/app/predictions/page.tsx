import type { Metadata } from "next";
import { Suspense } from "react";
import { PredictionExplorer } from "@/components/predictions/explorer";
import { Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Prediction Explorer" };

export default function PredictionsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[640px] w-full" />}>
      <PredictionExplorer />
    </Suspense>
  );
}
