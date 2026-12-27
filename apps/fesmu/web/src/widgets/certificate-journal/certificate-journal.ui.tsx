import { PdfPreview } from "@/shared/components/pdf-preview";
import { useEffect, useMemo, useState } from "react";
import type { ComponentProps, FC } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { CheckIcon, PrinterIcon, XIcon } from "lucide-react";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { CertificateCatalogEntry, CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { formatDate } from "@/features/utils/date";
import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { ValueInput } from "@/shared/components/document/value-input";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { certificateClient, certificateRegistration, certificateStatus } from "@/features/certificate/certificate.fn";
import { Textarea } from "@/shared/ui/textarea";
import { emptyPrintValue, printDefaults, type PrintValues } from "./certificate-print-values";

interface CertificateJournalTableProps extends ComponentProps<typeof CommonControlState> {
    list: CertificateOrderEntry[];
    actorId: bigint;
    canIssue: boolean;
    busy: bigint | null;
    onPrint: (order: CertificateOrderEntry) => void;
    onIssue: (order: CertificateOrderEntry) => void;
    onCancel: (order: CertificateOrderEntry) => void;
}

/** Кто и когда сдвинул заказ по пути «заказана → готова → выдана». */
const progress = (o: CertificateOrderEntry) => {
    if (o.status === CertificateOrderStatus.ISSUED) return `${o.issuedBy}, ${formatDate("datetime", o.issuedAt)}`;
    if (o.status === CertificateOrderStatus.READY) return `напечатал ${o.preparedBy}, ${formatDate("datetime", o.readyAt)}`;
    if (o.status === CertificateOrderStatus.CANCELLED) return `${o.preparedBy}: ${o.cancelReason}`;
    return `заказал ${o.orderedBy}`;
};

const CertificateJournalTable: FC<CertificateJournalTableProps> = ({ list, actorId, canIssue, busy, onPrint, onIssue, onCancel, ...state }) => (
    <CommonControlState {...state}>
        <Table aria-label="Журнал заказов справок" className="wrap-anywhere">
            <TableHeader>
                <TableRow>
                    <TableHead>Заказана</TableHead>
                    <TableHead>Студент</TableHead>
                    <TableHead>Факультет</TableHead>
                    <TableHead>Справка</TableHead>
                    <TableHead>Получение</TableHead>
                    <TableHead>Статус</TableHead>
                    {canIssue && <TableHead aria-label="Действия" />}
                </TableRow>
            </TableHeader>
            <TableBody>
                {list.map((order) => {
                    const st = certificateStatus(order);
                    const ordered = order.status === CertificateOrderStatus.ORDERED;
                    const ready = order.status === CertificateOrderStatus.READY;
                    const cancelled = order.status === CertificateOrderStatus.CANCELLED;
                    const disabled = busy === order.id;
                    return (
                        <TableRow key={order.id.toString()}>
                            <TableCell className="tabular-nums">{formatDate("datetime", order.createdAt)}</TableCell>
                            <TableCell>
                                <div className="flex flex-col">
                                    <span>{order.studentName}</span>
                                    {(order.group || order.recordBook) && (
                                        <span className="text-xs text-muted-foreground">
                                            {[order.group && `гр. ${order.group}`, order.recordBook && `зач. ${order.recordBook}`].filter(Boolean).join(" · ")}
                                        </span>
                                    )}
                                </div>
                            </TableCell>
                            <TableCell>
                                {order.faculty || <span className="text-muted-foreground">не определён</span>}
                            </TableCell>
                            <TableCell className="min-w-40 max-w-80 whitespace-normal">
                                {order.serviceName}
                                {order.taskNumber && <div className="text-xs text-muted-foreground">{order.taskNumber}</div>}
                                {order.registryNumber && (
                                    <div className="text-xs text-muted-foreground">{certificateRegistration(order)}</div>
                                )}
                            </TableCell>
                            <TableCell>{order.deliveryMethod === "electronic" ? "Электронное" : `Бумажное · ${order.copies} экз.`}</TableCell>
                            <TableCell>
                                <div className="flex flex-col gap-1">
                                    <Badge variant={st.tone} className="w-fit">{st.label}</Badge>
                                    <span className="max-w-64 text-xs text-muted-foreground">{progress(order)}</span>
                                </div>
                            </TableCell>
                            {canIssue && (
                                <TableCell>
                                    {order.studentMdmId !== actorId && <div className="flex flex-wrap justify-end gap-1.5">
                                        {!cancelled && (
                                            <Button size="sm" variant={ordered ? "default" : "outline"} disabled={disabled} onClick={() => onPrint(order)}>
                                                <PrinterIcon className="size-4" />
                                                {ordered ? "Печать" : order.deliveryMethod === "electronic" ? "Скачать для подписи" : "Перепечатать"}
                                            </Button>
                                        )}
                                        {ready && order.deliveryMethod === "paper" && (
                                            <Button size="sm" disabled={disabled} onClick={() => onIssue(order)}>
                                                <CheckIcon className="size-4" />
                                                Выдана
                                            </Button>
                                        )}
                                        {(ordered || ready) && (
                                            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onCancel(order)}>
                                                <XIcon className="size-4" />
                                                Отклонить
                                            </Button>
                                        )}
                                    </div>}
                                </TableCell>
                            )}
                        </TableRow>
                    );
                })}
            </TableBody>
        </Table>
    </CommonControlState>
);

interface CancelDialogProps {
    order: CertificateOrderEntry | null;
    onClose: () => void;
    onSubmit: (order: CertificateOrderEntry, reason: string) => Promise<void>;
}
/** Отклонение заказа: причину увидит студент в кабинете. */
const CancelDialog: FC<CancelDialogProps> = ({ order, onClose, onSubmit }) => {
    const [reason, setReason] = useState("");
    const [sending, setSending] = useState(false);
    const close = () => {
        setReason("");
        onClose();
    };
    const submit = async () => {
        if (!order || !reason.trim()) return;
        setSending(true);
        await onSubmit(order, reason.trim());
        setSending(false);
        close();
    };
    return (
        <Dialog open={order !== null} onOpenChange={(next) => !next && close()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Отклонить заказ</DialogTitle>
                    <DialogDescription>
                        {order?.studentName}. Причину студент увидит в кабинете — напишите, что ему сделать.
                    </DialogDescription>
                </DialogHeader>
                <Label htmlFor="certificate-reason">Причина отклонения</Label>
                <Textarea
                    id="certificate-reason"
                    required
                    autoFocus
                    rows={3}
                    maxLength={500}
                    placeholder="Например: нет приказа о зачислении — обратитесь в деканат"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                />
                <DialogFooter>
                    <Button variant="outline" onClick={close}>Отмена</Button>
                    <Button variant="destructive" disabled={!reason.trim() || sending} onClick={submit}>Отклонить</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

const fullName = (u: User) => `${u.lastName} ${u.firstName} ${u.patronymic ?? ""}`.trim();

interface OrderForDialogProps {
    users: User[];
    services: CertificateCatalogEntry[];
    loading: boolean;
    failed: boolean;
    retry: () => void;
    onClose: () => void;
    onSubmit: (student: User, serviceId: bigint, copies: number, values: PrintValues) => Promise<boolean>;
}
const OrderForDialog: FC<OrderForDialogProps> = ({ users, services, loading, failed, retry, onClose, onSubmit }) => {
    const [query, setQuery] = useState("");
    const [student, setStudent] = useState<User | null>(null);
    const [selected, setSelected] = useState<bigint>();
    const serviceId = selected ?? services[0]?.serviceId;
    const [copies, setCopies] = useState(1);
    const [sending, setSending] = useState(false);

    const matches = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (q.length < 2) return [];
        return users.filter((u) => fullName(u).toLowerCase().includes(q) || u.email.toLowerCase().includes(q)).slice(0, 20);
    }, [users, query]);

    const submit = async (values: PrintValues) => {
        if (!student || !serviceId || sending) return;
        setSending(true);
        const ok = await onSubmit(student, serviceId, copies, values);
        setSending(false);
        if (ok) onClose();
    };

    return (
        <Dialog open onOpenChange={(next) => !next && !sending && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Сформировать справку за студента</DialogTitle>
                    <DialogDescription>Бумажная справка сразу записывается в журнал как выданная вами.</DialogDescription>
                </DialogHeader>

                <CommonControlState isLoading={loading} isError={failed} isEmpty={!services.length}
                    styleWrapper="grid min-h-0 gap-4"
                    loading={<p>Загружаем услуги и студентов…</p>}
                    empty={<p>Нет доступных услуг с бумажной выдачей.</p>}
                    error={<CommonServiceError onRetry={retry} />}>
                    {student ? (
                        <div className="portal-action-row flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2">
                            <span>{fullName(student)}</span>
                            <Button variant="ghost" size="sm" disabled={sending} onClick={() => setStudent(null)}>Другой</Button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="certificate-student">Студент</Label>
                            <Input
                                id="certificate-student"
                                autoFocus
                                placeholder="ФИО или email (от 2 букв)"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                            />
                            {query.trim().length >= 2 && !matches.length && (
                                <p role="status" className="text-muted-foreground">Ничего не найдено</p>
                            )}
                            <div className="max-h-60 overflow-y-auto p-1">
                                {matches.map((u) => (
                                    <button
                                        key={u.id.toString()}
                                        type="button"
                                        className="portal-action-row block min-h-11 w-full rounded-xl px-2 py-2 text-left text-sm wrap-anywhere"
                                        onClick={() => setStudent(u)}
                                    >
                                        {fullName(u)} <span className="text-muted-foreground">{u.email}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="grid min-w-0 grid-cols-1 gap-2">
                        <Label htmlFor="certificate-service">Услуга</Label>
                        <Select disabled={sending} value={String(serviceId)} onValueChange={(v) => setSelected(BigInt(v))}>
                            <SelectTrigger id="certificate-service" className="w-full text-left"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                {services.map((service) => (
                                    <SelectItem key={String(service.serviceId)} value={String(service.serviceId)}>{service.serviceName}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Label htmlFor="certificate-count">Количество экземпляров</Label>
                        <Input
                            id="certificate-count"
                            className="w-24 max-w-full"
                            type="number"
                            min={1}
                            max={10}
                            disabled={sending}
                            value={copies}
                            onChange={(e) => setCopies(Math.min(10, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))}
                        />
                    </div>

                    {student && serviceId ? (
                        <PrintForm key={student.id + "-" + serviceId} serviceId={serviceId} busy={sending} onClose={onClose} onSubmit={submit} />
                    ) : (
                        <DialogFooter>
                            <Button variant="outline" onClick={onClose}>Отмена</Button>
                            <Button disabled><PrinterIcon />Сформировать</Button>
                        </DialogFooter>
                    )}
                </CommonControlState>
            </DialogContent>
        </Dialog>
    );
};

function PrintForm({ serviceId, order, busy, onClose, onSubmit }: {
    serviceId?: bigint;
    order?: CertificateOrderEntry;
    busy: boolean;
    onClose: () => void;
    onSubmit: (values: PrintValues) => Promise<void>;
}) {
    const orderId = order?.id;
    const [form, setForm] = useState<PrintValues & { fields: DocumentField[] }>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        certificateClient.certificatePrintFields({ serviceId, orderId }, { signal, timeoutMs: 10000 }).then(
            ({ fields, versionId }) => {
                if (!signal.aborted) setForm({ fields, versionId, manual: printDefaults(fields) });
            },
            () => { if (!signal.aborted) setFailed(true); },
        );
        return () => controller.abort();
    }, [serviceId, orderId, attempt]);

    const [preview, setPreview] = useState<Uint8Array>();
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [previewError, setPreviewError] = useState("");
    async function check(values: PrintValues) {
        if (!order) return;
        setLoadingPreview(true);
        setPreviewError("");
        try {
            const result = await certificateClient.certificatePreview({ id: order.id, ...values }, { timeoutMs: 30000 });
            if (!result.content.length) throw Error();
            setPreview(result.content);
        } catch (error) {
            const { code, rawMessage } = ConnectError.from(error);
            setPreviewError(code === Code.InvalidArgument || code === Code.FailedPrecondition
                ? rawMessage : "Не удалось открыть PDF. Проверьте поля и попробуйте ещё раз.");
        } finally {
            setLoadingPreview(false);
        }
    }

    const missing = form?.fields.filter(field => field.required && emptyPrintValue(form.manual[field.name])) ?? [];
    const unpublished = form && (!form.versionId || (order && order.versionId !== form.versionId));
    const blocked = busy || loadingPreview || !form || !!unpublished || missing.length > 0;
    return (
        <form className="grid min-w-0 gap-4" onSubmit={event => {
            event.preventDefault();
            if (blocked || !form) return;
            if (order && !preview) {
                void check({ manual: form.manual, versionId: form.versionId });
                return;
            }
            void onSubmit({ versionId: form.versionId, manual: form.manual });
        }}>
            {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
            {preview ? (
                <>
                    <p className="text-sm">{order?.deliveryMethod === "electronic"
                        ? "После подтверждения вы скачаете PDF для подписания. Студент увидит статус «Ожидает подписи»."
                        : "Это черновик. После подтверждения система присвоит номер, скачает PDF и сообщит студенту о готовности справки."}</p>
                    <PdfPreview content={preview} title="Черновик справки" />
                </>
            ) : unpublished ? (
                <p role="alert" className="text-destructive">Опубликованная версия шаблона недоступна. Обратитесь к администратору.</p>
            ) : (
                <CommonControlState isLoading={!form} isError={failed} isEmpty={false} styleWrapper="min-h-0"
                    loading={<p role="status">Загружаем поля справки…</p>}
                    error={<CommonServiceError service="шаблонов" onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />}>
                    {form && (form.fields.length ? (
                        <fieldset disabled={busy || loadingPreview} className="grid min-w-0 grid-cols-1 gap-3">
                            {form.fields.map(field => (
                                <div key={field.name} className="grid min-w-0 content-start gap-1.5">
                                    <span className="font-medium wrap-anywhere">{field.label}{field.required && " *"}</span>
                                    <ValueInput field={field} aria-label={field.label} disabled={busy} value={form.manual[field.name]}
                                        onChange={value => setForm({ ...form, manual: { ...form.manual, [field.name]: value ?? null } })} />
                                    {field.hint && <p className="text-xs text-muted-foreground wrap-anywhere">{field.hint}</p>}
                                    {missing.includes(field) && <p className="text-xs text-destructive">Обязательное поле</p>}
                                </div>
                            ))}
                        </fieldset>
                    ) : <p className="text-muted-foreground">Все данные заполняются автоматически.</p>)}
                </CommonControlState>
            )}
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Отмена</Button>
                {preview && <Button type="button" variant="outline" disabled={busy} onClick={() => setPreview(undefined)}>Изменить данные</Button>}
                <Button type="submit" disabled={blocked}><PrinterIcon />{busy || loadingPreview ? "Формируем…" : preview ? "Оформить справку" : order ? "Проверить PDF" : "Сформировать"}</Button>
            </DialogFooter>
        </form>
    );
}

function CertificatePrintDialog({ order, busy, onClose, onSubmit }: {
    order: CertificateOrderEntry;
    busy: boolean;
    onClose: () => void;
    onSubmit: (values: PrintValues) => Promise<boolean>;
}) {
    return (
        <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>Подготовить справку</DialogTitle>
                    <DialogDescription>{order.studentName} · {order.serviceName}</DialogDescription>
                </DialogHeader>
                <PrintForm order={order} key={order.id.toString()} busy={busy} onClose={onClose}
                    onSubmit={async values => { if (await onSubmit(values)) onClose(); }} />
            </DialogContent>
        </Dialog>
    );
}

export { CancelDialog, CertificateJournalTable, OrderForDialog, CertificatePrintDialog };
