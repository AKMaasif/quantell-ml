import type { Metadata } from "next";
import { ImpactSimulator } from "@/components/impact/simulator";

export const metadata: Metadata = { title: "Business Impact" };

export default function ImpactPage() {
  return <ImpactSimulator />;
}
