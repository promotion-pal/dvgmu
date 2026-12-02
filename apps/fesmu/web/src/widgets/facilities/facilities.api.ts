import { createClient } from "@connectrpc/connect";
import { RoomService } from "@fesmu/contract/facilities/service/room.service_pb";
import { connectTransport } from "@/shared/config/api";

export const roomClient = createClient(RoomService, connectTransport);
