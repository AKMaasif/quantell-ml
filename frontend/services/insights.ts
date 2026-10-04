import { apiGet, apiPost, DEMO_MODE } from "@/lib/api";
import type {
  AnomalyList,
  AnomalyQuery,
  BusinessAssumptions,
  Dashboard,
  ImpactRequest,
  ImpactResponse,
} from "@/lib/types";
import { demoAnomalies, demoAssumptions, demoDashboard, demoImpact } from "./demo";

export const getDashboard = () => (DEMO_MODE ? demoDashboard() : apiGet<Dashboard>("/api/dashboard"));

export const getAnomalies = (query: AnomalyQuery = {}) =>
  DEMO_MODE ? demoAnomalies(query) : apiGet<AnomalyList>("/api/anomalies", { ...query });

export const getBusinessAssumptions = () =>
  DEMO_MODE ? demoAssumptions() : apiGet<BusinessAssumptions>("/api/config/business-assumptions");

export const calculateImpact = (request: ImpactRequest) =>
  DEMO_MODE ? demoImpact(request) : apiPost<ImpactResponse>("/api/impact/calculate", request);
