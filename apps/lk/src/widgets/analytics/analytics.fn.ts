import { useCallback, useEffect, useState } from "react";
import type { Analytic } from "@fesmu/contract/analytics/entity/analytic.entity_pb";
import { fetchAnalytics } from "./analytics.api";

export function useAnalytics() {
  const [analytics, setAnalytics] = useState<Analytic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      setAnalytics(await fetchAnalytics());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { analytics, loading, error, refetch };
}
