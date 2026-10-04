import type { Metadata } from "next";
import { DailyIngestion } from "@/components/data/ingestion";
import { LearningLog, ModelStatus } from "@/components/data/model-status";

export const metadata: Metadata = { title: "Data & Model" };

export default function DataPage() {
  return (
    <div className="space-y-5">
      <ModelStatus />
      <DailyIngestion />
      <LearningLog />
    </div>
  );
}
