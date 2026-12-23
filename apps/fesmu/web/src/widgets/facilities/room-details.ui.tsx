import { RoomOwnership, RoomPurpose, type Room, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { DEPARTMENT_OPTIONS, teachingDepartmentLabel } from "@/shared/config/departments";
import { roomTitle } from "./room-import.model";

function time(minutes: number) {
    return [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, "0")).join(":");
}

export function RoomDetails({ room, titleId, site, siteLabel, types }: {
    room: Room; titleId?: string; site?: Site; siteLabel?: string; types?: RoomType[];
}) {
    const profile = room.profile;
    const department = profile?.responsibleDepartmentId;
    const labels = room.departments?.ids.map(teachingDepartmentLabel) ?? [];
    const typeName = types?.find(type => type.code === room.typeCode)?.name;
    const purpose = room.purpose === RoomPurpose.TEACHING ? "Учебное" : room.purpose === RoomPurpose.NON_TEACHING ? "Неучебное" : "Назначение не уточнено";
    const address = site?.address || room.location;
    const building = siteLabel || site?.name || (room.siteId && !site ? `Сведения о площадке недоступны · ${room.siteId}` : address);
    const addressInTitle = building === address || (site && building.startsWith(`${site.name} · ${address}`));
    const place = [!addressInTitle && address, site?.archived && !siteLabel && "Площадка в архиве",
        room.floor !== undefined && `${room.floor} этаж`].filter(Boolean).join(" · ");
    return <div className="min-w-0 space-y-1 wrap-anywhere"><h2 id={titleId} className="text-lg font-semibold leading-snug">{roomTitle(room.name, room.roomNumber, building)}</h2>
        <p className="text-sm">{typeName && `${typeName} · `}{purpose} · {room.ownership === RoomOwnership.EXTERNAL ? "Внешняя площадка" : room.ownership === RoomOwnership.UNIVERSITY ? "ДВГМУ" : "Принадлежность не уточнена"}
            {room.purpose === RoomPurpose.TEACHING && (room.capacity === undefined ? " · Вместимость не указана" : ` · Мест: ${room.capacity}`)}</p>
        {labels.length > 0 ? <p className="text-sm text-muted-foreground">{labels.join(" · ")}</p> :
            room.purpose === RoomPurpose.TEACHING && <p className="text-sm text-muted-foreground">За кафедрой не закреплено</p>}
        {place && <p className="text-sm text-muted-foreground">{place}</p>}
        {profile?.areaM2 !== undefined && <p className="text-sm">Площадь {profile.areaM2.toLocaleString("ru")} м²</p>}
        {!!room.equipment.length && <p className="text-sm">Оборудование · {room.equipment.join(", ")}</p>}
        {department !== undefined && <p className="text-sm">Ответственное подразделение · {DEPARTMENT_OPTIONS.find(d => d.value === department)?.label ?? `Код MDM ${department}`}</p>}
        {profile?.responsibleContact && <p className="text-sm">Контакт ответственного · {profile.responsibleContact}</p>}
        {profile?.bookable !== undefined && <p className="text-sm">{profile.bookable ? "Можно бронировать" : "Бронирование недоступно"}</p>}
        {room.opensAt !== undefined && room.closesAt !== undefined && <p className="text-sm">Время работы · {time(room.opensAt)}–{time(room.closesAt)}</p>}
        {room.description && <p className="text-sm text-muted-foreground wrap-anywhere whitespace-pre-wrap">{room.description}</p>}
        {room.closures.map(c => <p key={c.dateFrom} className="text-sm">Закрыто с {c.dateFrom} по {c.dateTo}{c.reason && ` · ${c.reason}`}</p>)}
    </div>;
}
