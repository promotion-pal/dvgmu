import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { NotificationInboxService } from "@fesmu/contract/notification/service/center.service_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { connectTransport } from "@/shared/config/api";
import { sessionState } from "@/shared/config/session";

let checkingSession: ReturnType<typeof sessionState> | undefined;

async function sessionEnded() {
  checkingSession ??= sessionState().finally(() => { checkingSession = undefined; });
  const state = await checkingSession;
  return state === "expired" || state === "signedOut" || state === "notLinked";
}

export const notificationTransport: Transport = {
  ...connectTransport,
  async unary(method, signal, timeout, headers, input, context) {
    const account = useUserProvider.getState().user?.uuid;
    const scoped = new Headers(headers);
    if (account) scoped.set("X-Notification-Account", account);
    try {
      return await connectTransport.unary(method, signal, timeout ?? 20_000, scoped, input, context);
    } catch (error) {
      const { code, rawMessage } = ConnectError.from(error);
      const changed = code === Code.FailedPrecondition && rawMessage === "Аккаунт изменился";
      const signedOut = code === Code.Unauthenticated && await sessionEnded();
      const session = useUserProvider.getState();
      if ((changed || signedOut) && account && session.user?.uuid === account && session.status !== "loading") {
        void session.load(true);
      }
      throw error;
    }
  },
};

export const inbox = createClient(NotificationInboxService, notificationTransport);
