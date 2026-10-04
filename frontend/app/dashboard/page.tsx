import type { Metadata } from "next";
import { Overview } from "@/components/dashboard/overview";

export const metadata: Metadata = { title: "NOC Overview" };

export default function DashboardPage() {
  return <Overview />;
}
