import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { urlCodec } from "@/widgets/schedula/features/lib/url-state";
import type { RoomType } from "@fesmu/contract/facilities/service/room.service_pb";

const floorList = urlCodec.list(urlCodec.integer);
const typeList = urlCodec.list(urlCodec.text);
const savedTypeCodes = ["-", "office", "classroom", "laboratory", "warehouse", "common_area"];

export function useRoomFilter(types?: RoomType[]) {
    const [params, setParams] = useSearchParams();
    const update = (key: string, value?: string) => setParams(current => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
    }, { replace: true });
    const floor = params.get("floor");
    const type = params.get("type");
    const floors = useMemo(() => floorList.parse(floor) ?? [], [floor]);
    const values = useMemo(() => typeList.parse(type)?.map(code =>
        /^[0-5]$/u.test(code) ? savedTypeCodes[Number(code)] : code) ?? [], [type]);
    const typeCodes = useMemo(() => values.map(code => code === "-" ? "" : code), [values]);
    return {
        reset: () => setParams(current => {
            const next = new URLSearchParams(current);
            for (const key of ["q", "floor", "type"]) next.delete(key);
            return next;
        }, { replace: true }),
        search: params.get("q") ?? "",
        setSearch: (search: string) => update("q", search),
        floors,
        setFloors: (next: number[]) => update("floor", floorList.format(next)),
        typeCodes,
        typeFilter: {
            values,
            onChange: (next: string[]) => update("type", typeList.format(next)),
            disabled: !types,
            options: [{ value: "-", label: "Без типа" }, ...(types?.map(type => ({ value: type.code, label: type.name })) ?? [])],
        },
    };
}
