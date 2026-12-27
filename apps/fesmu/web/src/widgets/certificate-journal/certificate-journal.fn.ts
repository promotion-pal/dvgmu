import { useState } from "react";
import { ConnectError, createClient } from "@connectrpc/connect";
import { toast } from "sonner";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { CertificateCatalogEntry, CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserRole, UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { useCan } from "@/features/access";
import { PermissionAction, PermissionSection } from "@/shared/config/permissions";
import { useUserProvider } from "@/features/provider/user.provider";
import { useFetchState } from "@/features/lib/fetch";
import { CERTIFICATE_STATUS, certificateClient, downloadFile } from "@/features/certificate/certificate.fn";
import type { PrintValues } from "./certificate-print-values";
import { connectTransport } from "@/shared/config/api";

const mdmClient = createClient(UserService, connectTransport);

const STATUS_LABEL = Object.fromEntries(
    Object.entries(CERTIFICATE_STATUS).map(([k, v]) => [k, v.label]),
) as Record<CertificateOrderStatus, string>;

const errorText = (error: unknown) => ConnectError.from(error).rawMessage;

const useCertificateJournal = (taskNumber?: string) => {
    const actorId = useUserProvider(user => user.userId);
    const canView = useCan(PermissionSection.CERTIFICATE, PermissionAction.FETCH);
    const canIssue = useCan(PermissionSection.CERTIFICATE, PermissionAction.POST);
    const orders = useFetchState<CertificateOrderEntry>();
    const [status, setStatus] = useState<CertificateOrderStatus>(CertificateOrderStatus.ORDERED);
    const [busy, setBusy] = useState<bigint | null>(null);
    // Чьи заказы видит сотрудник: факультеты его деканатов или все.
    const [scope, setScope] = useState<{ all: boolean; faculties: string[] }>({ all: true, faculties: [] });

    const fetch = async (next = status) => {
        orders.setLoading(true);
        orders.setError(false);
        try {
            const response = await certificateClient.certificateFetch({ taskNumber, status: taskNumber ? CertificateOrderStatus.UNSPECIFIED : next });
            orders.setList(response.orders.filter(order => !taskNumber || order.taskNumber === taskNumber));
            setScope({ all: response.allFaculties, faculties: response.faculties });
        } catch (error) {
            console.error("Ошибка при загрузке журнала справок:", error);
            orders.setError(true);
        } finally {
            orders.setLoading(false);
        }
    };

    const changeStatus = (next: CertificateOrderStatus) => {
        setStatus(next);
        void fetch(next);
    };

    const act = async (order: CertificateOrderEntry, run: () => Promise<void>, failure: string) => {
        setBusy(order.id);
        try {
            await run();
            await fetch();
            return true;
        } catch (error) {
            toast.error(`${failure}: ${errorText(error)}`);
            return false;
        } finally {
            setBusy(null);
        }
    };

    // Печать: документ скачивается, заказ — «готова к выдаче» (повторно — перепечатка).
    const print = (order: CertificateOrderEntry, values?: PrintValues) =>
        act(order, async () => {
            const response = await certificateClient.certificatePrint({
                id: order.id, versionId: order.versionId, manual: values?.manual,
            });
            downloadFile(response.fileName, response.content);
            if (order.status === CertificateOrderStatus.ORDERED) {
                toast.success(order.deliveryMethod === "electronic" ? "Справка ожидает подписи" : `Готова к выдаче: ${order.studentName}. Студент увидит это в кабинете.`);
            }
        }, "Не удалось сформировать справку");

    // Выдана: студент расписался и забрал.
    const issue = (order: CertificateOrderEntry) =>
        act(order, async () => {
            await certificateClient.certificateIssue({ id: order.id });
            toast.success(`Выдана: ${order.studentName}`);
        }, "Не удалось отметить выдачу");

    // Отклонить с причиной — её увидит студент.
    const cancel = async (order: CertificateOrderEntry, reason: string) => {
        await act(order, async () => {
            await certificateClient.certificateCancel({ id: order.id, reason });
            toast.success(`Заказ отклонён: ${order.studentName}`);
        }, "Не удалось отклонить заказ");
    };

    // Сформировать за студента: сразу записывается выданной.
    const orderFor = async (student: User, serviceId: bigint, copies: number, values: PrintValues) => {
        try {
            const response = await certificateClient.certificateOrder({ userId: student.id, serviceId, copies, deliveryMethod: "paper", ...values });
            if (!response.success) {
                toast.error(response.message || "Не удалось сформировать справку");
                return false;
            }
            downloadFile(response.fileName, response.content);
            toast.success("Справка сформирована и выдана");
            if (canView) await fetch();
            return true;
        } catch (error) {
            toast.error(`Не удалось сформировать справку: ${errorText(error)}`);
            return false;
        }
    };

    return { actorId, canView, canIssue, orders, status, changeStatus, fetch, print, issue, cancel, busy, scope, orderFor };
};

/** Список пользователей MDM для выбора студента. */
const useStudentPicker = () => {
    const users = useFetchState<User>();
    const actorId = useUserProvider(user => user.userId);
    const [services, setServices] = useState<CertificateCatalogEntry[]>([]);
    const load = async () => {
        users.setLoading(true);
        users.setError(false);
        try {
            const [catalog, students] = await Promise.all([
                certificateClient.certificateCatalog({}),
                users.list.length ? users.list : mdmClient.userFetch({}).then(({ users }) =>
                    users.filter(u => u.id !== actorId && u.status === UserStatus.ACTIVE && u.roles.includes(UserRole.STUDENT))),
            ]);
            setServices(catalog.services);
            users.setList(students);
        } catch (error) {
            users.setError(true);
            toast.error(`Не удалось загрузить данные для выдачи: ${errorText(error)}`);
        } finally {
            users.setLoading(false);
        }
    };
    return { users, services, load };
};

export { STATUS_LABEL, useCertificateJournal, useStudentPicker };
