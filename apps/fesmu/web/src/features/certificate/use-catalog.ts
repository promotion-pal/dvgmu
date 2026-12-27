import { useEffect, useState } from "react";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { listRequestServices } from "@/features/tasks/api";

export function canOrderCertificate(service: Service) {
  return service.active && service.certificateJournal && !service.registrationOnly &&
    service.publishedVersionId > 0n && (service.paper || service.electronic);
}

export function useCatalog(enabled: boolean) {
  const [items, setItems] = useState<Service[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  function retry() {
    setItems(undefined);
    setError(false);
    setAttempt((previous) => previous + 1);
  }
  useEffect(() => {
    if (!enabled) return;
    let controller = new AbortController();
    function load() {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      listRequestServices(signal, "")
        .then(({ services }) => {
          if (!signal.aborted) {
            setItems(services.filter(canOrderCertificate));
            setError(false);
          }
        })
        .catch(() => {
          if (!signal.aborted) setError(true);
        });
    }
    load();
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
    };
  }, [enabled, attempt]);
  return { items, error, retry };
}
