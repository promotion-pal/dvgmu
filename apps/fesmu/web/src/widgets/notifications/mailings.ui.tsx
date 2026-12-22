import { useContext, type PropsWithChildren } from "react";
import { Code } from "@connectrpc/connect";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { campaigns, canSend, NotificationAdmin } from "./admin";
import { MailingAccess } from "./mailing-access.fn";
import { useInboxQuery } from "./notifications.fn";

export function MailingAccessProvider({ children }: PropsWithChildren) {
  const access = useInboxQuery((signal) => campaigns.getAccess({}, { signal }));
  return <MailingAccess.Provider value={access}>{children}</MailingAccess.Provider>;
}

export function Mailings() {
  const access = useContext(MailingAccess);
  if (!access) return null;
  if (!access.data && access.error && access.error.code !== Code.PermissionDenied) {
    return <CommonServiceError service="рассылок" onRetry={access.retry} />;
  }
  if (!access.data && access.busy) return <p role="status">Проверяем права на рассылку…</p>;
  if (!access.data || !canSend(access.data)) {
    return <p role="alert">У вас нет права на создание рассылок.</p>;
  }
  const { admin, global, facultyCodes, departmentIds } = access.data;
  const scope = JSON.stringify([admin, global, facultyCodes.toSorted(), departmentIds.toSorted()]);
  return (
    <>
      {access.error && <p role="status">Не удалось обновить права. <Button variant="link" onClick={access.retry}>Повторить</Button></p>}
      <NotificationAdmin key={scope} access={access.data} />
    </>
  );
}
