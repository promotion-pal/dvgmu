import { RoomOwnership, RoomPurpose, type Room, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { DEPARTMENT_OPTIONS, teachingDepartmentLabel } from "@/shared/config/departments";
import { CalendarCheckIcon, CalendarXIcon, MapPinIcon } from "lucide-react";
import { roomTitle } from "@/shared/lib/room-labels";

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
    const BookingIcon = profile?.bookable ? CalendarCheckIcon : CalendarXIcon;
    return <div className="min-w-0 flex-1 space-y-2 text-sm wrap-anywhere">
        <h2 id={titleId} className="text-xl leading-snug font-semibold tracking-tight">{roomTitle(room.name, room.roomNumber, building)}</h2>
        {place && <p className="flex items-start gap-1.5 text-muted-foreground"><MapPinIcon className="mt-0.5 size-4 shrink-0 text-brand" />{place}</p>}
        <p>{typeName || room.typeCode || "Без типа"} · {purpose} · {room.ownership === RoomOwnership.EXTERNAL ? "Внешняя площадка" : room.ownership === RoomOwnership.UNIVERSITY ? "ДВГМУ" : "Принадлежность не уточнена"}</p>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums [&_dt]:text-muted-foreground">
            {room.purpose === RoomPurpose.TEACHING && <div className="flex flex-wrap gap-x-1">
                <dt>{room.capacity === undefined ? "Вместимость" : "Мест"}</dt><dd className="font-medium">{room.capacity ?? "не указана"}</dd>
            </div>}
            {profile?.areaM2 !== undefined && <div className="flex flex-wrap gap-x-1"><dt>Площадь</dt><dd className="font-medium">{profile.areaM2.toLocaleString("ru")} м²</dd></div>}
            {room.opensAt !== undefined && room.closesAt !== undefined && <div className="flex flex-wrap gap-x-1">
                <dt>Время работы</dt><dd className="font-mono">{time(room.opensAt)}–{time(room.closesAt)}</dd>
            </div>}
            {(labels.length > 0 || room.purpose === RoomPurpose.TEACHING) && <div className="flex w-full flex-wrap gap-x-2">
                <dt className={labels.length ? undefined : "sr-only"}>{labels.length > 1 ? "Кафедры" : "Кафедра"}</dt><dd>{labels.length > 1 && <strong>Межкафедральное · </strong>}{labels.join(" · ") || "За кафедрой не закреплено"}</dd>
            </div>}
            {!!room.equipment.length && <div className="flex w-full flex-wrap gap-x-2"><dt>Оборудование</dt><dd>{room.equipment.join(", ")}</dd></div>}
            {department !== undefined && <div className="flex w-full flex-wrap gap-x-2">
                <dt>Ответственное подразделение</dt><dd>{DEPARTMENT_OPTIONS.find(d => d.value === department)?.label ?? `Код MDM ${department}`}</dd>
            </div>}
            {profile?.responsibleContact && <div className="flex w-full flex-wrap gap-x-2"><dt>Контакт ответственного</dt><dd>{profile.responsibleContact}</dd></div>}
        </dl>
        {profile?.bookable !== undefined && <p className="flex w-fit items-center gap-2 rounded-xl bg-muted px-3 py-1 font-medium">
            <BookingIcon className="size-4 shrink-0" />{profile.bookable ? "Можно бронировать" : "Бронирование недоступно"}
        </p>}
        {room.description && <p className="whitespace-pre-wrap text-muted-foreground">{room.description}</p>}
        {room.closures.map(c => <p key={c.dateFrom} className="text-warning">Закрыто с {c.dateFrom} по {c.dateTo}{c.reason && ` · ${c.reason}`}</p>)}
    </div>;
}
