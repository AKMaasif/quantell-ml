import type { Metadata } from "next";
import { Suspense } from "react";
import { AnomalyCenter } from "@/components/anomalies/anomaly-center";
import { Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Anomaly Center" };

export default function AnomaliesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[560px] w-full" />}>
      <AnomalyCenter />
    </Suspense>
  );
}
