import type { Infrastructure } from "@fesmu/contract/fesmu/entity/v1/infrastructure.entity_pb";
import { CommonPopover } from "@/shared/components/menu";
import { CommonControlState } from "@/shared/components/state/control-state";
import { CommonModal } from "@/shared/components/modal";
import { Card } from "@/shared/ui/card";
import type { ComponentProps, FC } from "react";
import { Building2Icon, UsersIcon } from "lucide-react";
import { LocationCommonType } from "@fesmu/contract/fesmu/enum/v1/location.enum_pb";
import { LOCATION_COMMON_TYPE_LABEL } from "./infrastructure.fn";
import type { useInfrastructure } from "./infrastructure.fn";
import { floorLabel, groupByFloor } from "./infrastructure.filter";

interface InfrastructureProps {
    activeMenu: ReturnType<typeof useInfrastructure>["activeMenu"]
}

interface InfrastructureListProps extends ComponentProps<typeof CommonControlState>, InfrastructureProps {
    list: Infrastructure[]
    infrastructureModal: ReturnType<typeof useInfrastructure>["infrastructureModal"]
}
const InfrastructureList: FC<InfrastructureListProps> = ({ list, activeMenu, infrastructureModal, ...state }) => {
    return (
        <>
            <CommonControlState {...state}>
                <div className="flex flex-col gap-8">
                    {groupByFloor(list).map(group => (
                        <section key={group.floor} className="flex flex-col gap-3">
                            <div className="flex items-center gap-2">
                                <h2 className="h3">{floorLabel(group.floor)}</h2>
                                <span className="text-xs text-muted-foreground">{group.items.length}</span>
                            </div>

                            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">
                                {group.items.map(item => <InfrastructureItem
                                    item={item}
                                    key={item.id.toString()}
                                    activeMenu={activeMenu}
                                />)}
                            </div>
                        </section>
                    ))}
                </div>
            </CommonControlState>

            <CommonModal
                {...infrastructureModal}
                title={infrastructureModal.modalConfig[infrastructureModal.type].title}
                description={infrastructureModal.modalConfig[infrastructureModal.type].description}
            >
                {infrastructureModal.modalConfig[infrastructureModal.type].component}
            </CommonModal>
        </>
    );
};

interface InfrastructureItemProps extends InfrastructureProps {
    item: Infrastructure
}
const InfrastructureItem: FC<InfrastructureItemProps> = ({ item, activeMenu }) => {
    return (
        <Card className="portal-action-card gap-3 p-4 wrap-anywhere transition-colors">
            <div className="flex items-center justify-between gap-2">
                <p className="icon-inline min-w-0 gap-2 text-base font-semibold tracking-tight">
                    <Building2Icon className="size-4 shrink-0 text-brand" />
                    {item.title || "Без названия"}
                </p>

                {activeMenu && (
                    <CommonPopover label={`Действия · ${item.title || "Без названия"}`} items={activeMenu(item.id)} />
                )}
            </div>

            {item.description && (
                <p className="text-sm text-muted-foreground">
                    {item.description}
                </p>
            )}

            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 tabular-nums text-muted-foreground">
                <span>
                    {[
                        item.floor ? `Этаж ${item.floor}` : "",
                        item.room && !item.title.includes(String(item.room)) ? `каб. ${item.room}` : "",
                        item.location !== LocationCommonType.UNSPECIFIED ? LOCATION_COMMON_TYPE_LABEL[item.location] : "",
                    ].filter(Boolean).join(" · ")}
                </span>

                {item.userIds.length > 0 && (
                    <span className="icon-inline gap-1">
                        <UsersIcon className="size-4" /><span className="sr-only">Пользователей</span>
                        {item.userIds.length}
                    </span>
                )}
            </div>
        </Card>
    );
};

export { InfrastructureList };
