import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

export const connectTransport = createAuthenticatedTransport(ENV.GATEWAY + "/api/salaria");
