import type { FC } from "react";
import { PlusIcon } from "lucide-react";
import { QrDesigner } from "@/shared/components/qr-designer";
import { AnalyticQrBatchButton } from "./analytic-qr-batch";
import { AnalyticQrScanButton } from "./analytic-qr-scan";
import { Can, useCan } from "@/features/access";
import { PermissionSection } from "@/shared/config/permissions";

import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { CommonPopover } from "@/shared/components/menu";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";

import type { AnalyticType } from "@fesmu/contract/analytics/enum/analytic.enum_pb";
import { useAnalytic, buildAnalyticQrUrl } from "./analytic.fn";
import { analyticCategoryEmoji, extractAnalyticCategory } from "./analytic.utils";

const typeLabel = (type: AnalyticType) =>
  extractAnalyticCategory.find((o) => o.value === type)?.label ?? "—";

const typeOptions = extractAnalyticCategory.map(({ value, label }) => ({ value: String(value), label }));

export const AnalyticComponent: FC = () => {
  const canEdit = useCan(PermissionSection.ANALYTICS);
  const { analyticRes, analyticModal, qrModal, activeMenu, openScanned } = useAnalytic({ canEdit });

  const filtered = Boolean(analyticRes.searchQuery || analyticRes.selectedType !== "all");

  return (
    <CommonWrapper
      title="Опросники"
      description="Анкеты инфраструктуры с QR-кодами: по коду сотрудник открывает форму и оценивает объект."
      action={
        <>
          <AnalyticQrScanButton onFound={openScanned} />
          <AnalyticQrBatchButton list={analyticRes.list} fileName="qr-опросы" />
          <Can section={PermissionSection.ANALYTICS}>
            <Button type="button" onClick={() => analyticModal.openModal("create")}>
              <PlusIcon />
              Создать объект
            </Button>
          </Can>
        </>
      }
      filter={{
        render: {
          count: analyticRes.loading || analyticRes.error ? undefined : analyticRes.list.length,
          collapsedSummary: analyticRes.selectedType === "all" ? undefined : typeLabel(analyticRes.selectedType),
          onReset: filtered ? () => {
            analyticRes.setSearchQuery("");
            analyticRes.setSelectedType("all");
          } : undefined,
          search: (
            <CommonSearchInput
              placeholder="Поиск по названию"
              value={analyticRes.searchQuery}
              onChange={analyticRes.setSearchQuery}
            />
          ),
          children: (
            <CommonFilterSelect
              label="Тип опроса"
              allLabel="Все типы"
              options={typeOptions}
              value={analyticRes.selectedType === "all" ? undefined : String(analyticRes.selectedType)}
              onChange={(value) => analyticRes.setSelectedType(value === undefined ? "all" : Number(value) as AnalyticType)}
            />
          ),
        },
      }}
    >
      <CommonControlState
        isLoading={analyticRes.loading}
        isError={analyticRes.error}
        isEmpty={analyticRes.empty}
        filtered={filtered}
        error={<CommonServiceError service="аналитики" onRetry={analyticRes.refetch} />}
      >
        <div className="portal-kpis">
          {analyticRes.list.map((item) => (
            <Card key={item.id.toString()} className="portal-action-card gap-2 p-4 wrap-anywhere transition-colors">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-base font-semibold">{item.name}</p>
                <CommonPopover label={`Действия · ${item.name}`} items={activeMenu(item)} />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary">{typeLabel(item.type)}</Badge>
                <span>QR: {item.qr.toString()}</span>
                <span>· оценок: {item.ratings.length}</span>
              </div>
              {item.transcript && (
                <p className="text-sm text-muted-foreground">В аналитике: {item.transcript}</p>
              )}
              <a
                href={buildAnalyticQrUrl(item.qr)}
                target="_blank"
                rel="noreferrer"
                className="mt-auto w-fit max-w-full pt-1 text-sm text-brand underline underline-offset-4"
              >
                {buildAnalyticQrUrl(item.qr)}
              </a>
            </Card>
          ))}
        </div>
      </CommonControlState>

      <CommonModal
        {...analyticModal}
        title={analyticModal.modalConfig[analyticModal.type].title}
        description={analyticModal.modalConfig[analyticModal.type].description}
      >
        {analyticModal.modalConfig[analyticModal.type].component}
      </CommonModal>

      <CommonModal
        open={qrModal.isOpen}
        onOpenChange={(open) => !open && qrModal.close()}
        title="QR-код объекта"
        description="Выберите оформление, распечатайте и разместите рядом с объектом — сотрудник сканирует и открывает опросник."
        className="max-h-[92vh] overflow-y-auto sm:max-w-5xl"
      >
        {qrModal.targetId != null && (() => {
          const target = analyticRes.list.find((i) => i.qr === qrModal.targetId);
          return (
            <QrDesigner
              subtitle="Отсканируйте и оцените"
              key={qrModal.targetId.toString()}
              value={buildAnalyticQrUrl(qrModal.targetId)}
              title={target?.name ?? "Опрос"}
              emoji={target ? analyticCategoryEmoji(target.type) : undefined}
            />
          );
        })()}
      </CommonModal>
    </CommonWrapper>
  );
};
