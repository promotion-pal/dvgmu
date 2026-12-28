import { useEffect, useState } from "react";
import {
  CertificateOrderStatus as Status,
  type CertificateOrderEntry as Order,
} from "@fesmu/contract/tasks/service/certificate_service_pb";
import { certificateClient } from "@/features/certificate/certificate.fn";
import { useUserProvider } from "@/widgets/session";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";

export function useCertificateRequests(target?: string | null, listQuery?: string) {
  const user = useUserProvider((s) => s.user?.uuid);
  const student = useUserProvider((s) => s.user?.roles.includes(UserRole.STUDENT) === true);
  const [revision, reload] = useState(0);
  const [data, setData] = useState<{ owner: string; orders: Order[]; failed: boolean }>();
  const [changed, refresh] = useState(0);
  useEffect(() => {
    if (!user || (!student && !target)) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let previous: Order[] | undefined;
    async function read(remaining: number) {
      try {
        const { orders } = await certificateClient.certificateMyFetch({}, { signal, timeoutMs: 10000 });
        if (signal.aborted) return;
        setData({ owner: user!, orders, failed: false });
        if (previous?.some((o) => !o.taskNumber && orders.some((n) => n.id === o.id && n.taskNumber)))
          refresh((n) => n + 1);
        previous = orders;
        // Registration in Tasks happens asynchronously. Never poll historical orders indefinitely.
        if (
          remaining &&
          orders.some(
            (o) =>
              !o.taskNumber &&
              o.status === Status.ORDERED &&
              (String(o.id) === target || Date.now() - Number(o.createdAt?.seconds) * 1000 < 60000),
          )
        ) {
          timer = window.setTimeout(() => void read(remaining - 1), 2500);
        }
      } catch {
        if (!signal.aborted) setData((old) => ({
          owner: user!, orders: old && old.owner === user ? old.orders : [], failed: true,
        }));
      }
    }
    void read(6);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [revision, user, student, target, listQuery]);
  const current = data?.owner === user ? data : undefined;
  return {
    orders: current?.orders ?? [],
    loading: !current && (student || !!target),
    failed: current?.failed,
    changed,
    synced: () => refresh((n) => n + 1),
    retry: () => reload((n) => n + 1),
    issued: (id: bigint) => {
      setData(
        (old) =>
          old && { ...old, orders: old.orders.map((o) => (o.id === id ? { ...o, status: Status.ISSUED } : o)) },
      );
      reload((n) => n + 1);
    },
  };
}
