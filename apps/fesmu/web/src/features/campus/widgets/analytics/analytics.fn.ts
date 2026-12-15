import { useCallback } from "react";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { fetchAnalytics } from "@/features/campus/widgets/analytics/analytics.api";
import { useRemoteList } from "@/features/campus/shared/lib/remote-list.fn";

export function useAnalytics() {
  const loadAnalytics = useCallback(() => fetchAnalytics(), []);
  const {
    items: analytics,
    loading,
    error,
    reload: refetch,
  } = useRemoteList<Analytic>(loadAnalytics);

  return { analytics, loading, error, refetch };
}
