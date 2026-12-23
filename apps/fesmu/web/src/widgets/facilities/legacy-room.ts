import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { RoomLinkService } from "@fesmu/contract/fesmu/service/v1/room_link.service_pb";
import { connectTransport } from "@/shared/config/api";

const links = createClient(RoomLinkService, connectTransport);

export async function resolveLegacyRoom(id: string) {
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
        throw new ConnectError("Некорректная ссылка", Code.InvalidArgument);
    }
    const { roomId } = await links.roomLinkByID({ legacyId: BigInt(id) });
    return roomId;
}
