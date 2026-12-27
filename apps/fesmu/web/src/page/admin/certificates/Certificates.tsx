import { Link } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { ACCESS } from "@/shared/config/access";
import { ENV } from "@/shared/config/env";
import { ROUTE } from "@/shared/config/path";
import { useEffect, useState } from "react";
import { FilePlusIcon } from "lucide-react";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { CommonWrapper } from "@/shared/components/wrapper";
import { Button } from "@/shared/ui/button";
import { CommonFilterSelect } from "@/shared/components/filter";
import { CancelDialog, CertificateJournalTable, OrderForDialog, CertificatePrintDialog, STATUS_LABEL, useCertificateJournal, useStudentPicker } from "@/widgets/certificate-journal";

const STATUSES = [
    CertificateOrderStatus.ORDERED,
    CertificateOrderStatus.READY,
    CertificateOrderStatus.ISSUED,
    CertificateOrderStatus.CANCELLED,
    CertificateOrderStatus.UNSPECIFIED,
];

export default function CertificatesPage() {
    const journal = useCertificateJournal();
    const picker = useStudentPicker();
    const { canView, canIssue } = journal;
    const admin = useUserProvider((user) => user.hasRole(...ACCESS.ADMIN));
    const [orderOpen, setOrderOpen] = useState(false);
    const [cancelling, setCancelling] = useState<CertificateOrderEntry | null>(null);
    const [printing, setPrinting] = useState<CertificateOrderEntry | null>(null);
    const scopeText = journal.scope.all
        ? "все факультеты"
        : journal.scope.faculties.join(", ");

    useEffect(() => {
        // Журнал — по праву просмотра; без него остаётся только «Сформировать».
        if (canView) void journal.fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canView]);

    const openOrder = () => {
        void picker.load();
        setOrderOpen(true);
    };

    return (
        <CommonWrapper
            title="Справки"
            description={
                canView
                    ? `Бумажные справки отмечайте выданными после получения. Электронные ждут подписи. Видны заказы: ${scopeText}.`
                    : "Формирование справок за студентов"
            }
            action={
                canIssue && (
                    <Button onClick={openOrder}>
                        <FilePlusIcon className="size-4" />
                        Сформировать за студента
                    </Button>
                )
            }
            filter={
                canView
                    ? {
                          render: {
                              count: journal.orders.loading || journal.orders.error ? undefined : journal.orders.list.length,
                              children: (
                                  <CommonFilterSelect
                                      label="Статус заказа"
                                      value={String(journal.status)}
                                      onChange={(v) => journal.changeStatus(Number(v) as CertificateOrderStatus)}
                                      options={STATUSES.map((s) => ({
                                          value: String(s),
                                          label: s === CertificateOrderStatus.UNSPECIFIED ? "Все"
                                              : s === CertificateOrderStatus.READY ? "Готова к выдаче или ждёт подписи" : STATUS_LABEL[s],
                                      }))}
                                  />
                              ),
                          },
                      }
                    : undefined
            }
        >
            <>
                {admin && ENV.LOCAL_TASKS && (
                    <Button asChild variant="outline" className="mb-4">
                        <Link to={ROUTE.TASK_DICTIONARIES}>Настроить услуги и маршруты</Link>
                    </Button>
                )}
                {canView && (
                    <CertificateJournalTable
                        list={journal.orders.list}
                        actorId={journal.actorId}
                        canIssue={canIssue}
                        busy={journal.busy}
                        onPrint={order => {
                            if (order.status === CertificateOrderStatus.ORDERED) setPrinting(order);
                            else void journal.print(order);
                        }}
                        onIssue={journal.issue}
                        onCancel={setCancelling}
                        isLoading={journal.orders.loading}
                        isError={journal.orders.error}
                        isEmpty={journal.orders.list.length === 0}
                        filtered={journal.status !== CertificateOrderStatus.UNSPECIFIED}
                    />
                )}
                {printing && (
                    <CertificatePrintDialog order={printing} busy={journal.busy === printing.id}
                        onClose={() => setPrinting(null)} onSubmit={values => journal.print(printing, values)} />
                )}
                <CancelDialog order={cancelling} onClose={() => setCancelling(null)} onSubmit={journal.cancel} />
                {canIssue && orderOpen && (
                    <OrderForDialog
                        users={picker.users.list}
                        services={picker.services}
                        loading={picker.users.loading}
                        failed={picker.users.error}
                        retry={picker.load}
                        onClose={() => setOrderOpen(false)}
                        onSubmit={journal.orderFor}
                    />
                )}
            </>
        </CommonWrapper>
    );
}
