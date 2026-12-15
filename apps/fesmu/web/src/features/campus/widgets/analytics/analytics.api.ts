import { isAnalyticTypeEnabled } from "@/widgets/analytic";
import { createClient } from "@connectrpc/connect";
import { AnalyticService } from "@fesmu/contract/analytics/service/analytic.service_pb";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { connectTransport } from "@/shared/config/api";

const client = createClient(AnalyticService, connectTransport);

export async function fetchAnalytics(signal?: AbortSignal): Promise<Analytic[]> {
  const analytics: Analytic[] = [];
  for await (const response of client.analyticFetch({}, { signal })) {
    if (response.entity && isAnalyticTypeEnabled(response.entity.type)) analytics.push(response.entity);
  }
  return analytics;
}
