import { createClient } from "@connectrpc/connect";
import { SchedulaService } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { connectTransport } from "@/widgets/schedula/schedula-transport";

export const schedulaClient = createClient(SchedulaService, connectTransport);
