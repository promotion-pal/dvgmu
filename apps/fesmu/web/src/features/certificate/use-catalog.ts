import { useEffect, useState } from "react";
import type { FileGenerateType } from "@fesmu/contract/file/enum/file.enum_pb";
import { ENV } from "@/shared/config/env";

export type Kind = {
  type: FileGenerateType;
  label: string;
  archived: boolean;
  destination: number;
  revision: number;
};
export const catalogUrl = ENV.API + "/certificate-catalog";

export function useCatalog(enabled = true) {
  const [items, setItems] = useState<Kind[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let controller = new AbortController();
    function load() {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetch(catalogUrl, { credentials: "include", signal })
        .then(async (res) => {
          if (!res.ok) throw Error();
          const data = await res.json();
          if (!signal.aborted) {
            setItems(data);
            setError(false);
          }
        })
        .catch(() => {
          if (!signal.aborted) setError(true);
        });
    }
    load();
    window.addEventListener("catalog-updated", load);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("catalog-updated", load);
      window.removeEventListener("focus", load);
    };
  }, [enabled]);
  return {
    items,
    error,
    active: items.filter((i) => !i.archived),
    label: (id: number) => items.find((i) => i.type === id)?.label,
  };
}
