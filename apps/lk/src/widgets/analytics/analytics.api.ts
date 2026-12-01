import { createClient } from "@connectrpc/connect";
import { AnalyticService } from "@fesmu/contract/analytics/service/analytic.service_pb";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const client = createClient(AnalyticService, createAuthenticatedTransport(ENV.ANALYTICS));

export async function fetchAnalytics(): Promise<Analytic[]> {
  const analytics: Analytic[] = [];
  for await (const response of client.analyticFetch({})) {
    if (response.entity) analytics.push(response.entity);
  }
  return analytics;
}
