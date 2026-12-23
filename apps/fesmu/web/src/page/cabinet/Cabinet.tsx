import { useEffect, useState } from "react";
import {
  BookOpenIcon,
  CalendarIcon,
  ClockIcon,
  FileTextIcon,
  GraduationCapIcon,
  HomeIcon,
  IdCardIcon,
  MailIcon,
  PhoneIcon,
  UsersIcon,
} from "lucide-react";
import type { FileGenerateType } from "@fesmu/contract/file/enum/file.enum_pb";
import { useCatalog } from "@/features/certificate/use-catalog";
import { CERTIFICATE_TYPES, typeLabel } from "@/widgets/certificate-journal/certificate-journal.fn";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { CERTIFICATE_STATUS, useCertificateOrder, useMyCertificates } from "@/features/certificate/certificate.fn";
import { formatDate } from "@/features/utils/date";
import { useLoadUser } from "@/features/provider/user.provider";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonLoadingOverlay } from "@/shared/components/state";
import { PersonDetails } from "@/shared/components/person";
import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

export function StudentCabinet() {
  const { profile, student, status } = useLoadUser();
  const mine = useMyCertificates();
  const { step, order, reset, receipt } = useCertificateOrder(() => void mine.fetch());
  const [open, setOpen] = useState(false);
  const catalog = useCatalog();
  const [selected, setKind] = useState<FileGenerateType>(CERTIFICATE_TYPES[0].type);
  const kind = catalog.active.find(i=>i.type===selected)?.type ?? catalog.active[0]?.type;
  const [delivery, setDelivery] = useState<"paper" | "electronic">("paper");
  const [copies, setCopies] = useState(1);

  useEffect(() => {
    if (status === "ready") void mine.fetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  if (status !== "ready" || !profile) return null;

  const fullName = [profile.lastName, profile.firstName].filter(Boolean).join(" ");
  const initials = `${profile.lastName[0] ?? ""}${profile.firstName[0] ?? ""}`.toUpperCase();

  const handleOpenChange = (next: boolean) => {
    if (step === "loading") return;
    setOpen(next);
    if (!next) {
      setDelivery("paper");
      setCopies(1);
      setKind(CERTIFICATE_TYPES[0].type);
      reset();
    }
  };

  const handleSubmit = async () => {
    if (!kind) return;
    await order(kind, delivery === "paper" ? copies : 1, delivery);
  };

  return (
    <CommonWrapper title="Личный кабинет" description="Ваши персональные данные">
      <div className="flex min-w-0 max-w-3xl flex-col gap-6 wrap-anywhere">
        <Card className="p-5">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar size="lg">
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>

            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-base font-semibold text-foreground">{fullName}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {student && <Badge variant="secondary">{student.status}</Badge>}
                <span className="icon-inline min-w-0 gap-1 [&>svg]:shrink-0">
                  <MailIcon className="size-3" />
                  {profile.email}
                </span>
                {student?.phone && (
                  <span className="icon-inline min-w-0 gap-1 [&>svg]:shrink-0">
                    <PhoneIcon className="size-3" />
                    {student.phone}
                  </span>
                )}
              </div>
            </div>
          </div>
        </Card>

        {student && (
          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Данные об обучении</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <PersonDetails
                rows={[
                  { icon: <UsersIcon className="size-4" />, label: "Группа", value: student.group },
                  { icon: <GraduationCapIcon className="size-4" />, label: "Факультет", value: student.faculty },
                  { icon: <ClockIcon className="size-4" />, label: "Курс", value: `${student.course} курс` },
                  { icon: <BookOpenIcon className="size-4" />, label: "№ зачётки", value: student.recordBook },
                  { icon: <IdCardIcon className="size-4" />, label: "Форма обучения", value: student.educationForm },
                  {
                    icon: <HomeIcon className="size-4" />,
                    label: "Общежитие",
                    value: student.needsDormitory ? "Требуется" : "Не требуется",
                  },
                  { icon: <CalendarIcon className="size-4" />, label: "Дата рождения", value: student.birthday },
                ]}
              />
            </CardContent>
          </Card>
        )}

        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Заказ справок</CardTitle>
            <CardDescription>Выберите справку и способ получения. Следить за статусом можно в разделе «Мои справки».</CardDescription>
          </CardHeader>
          <CardContent className="portal-pair px-0">
            {catalog.active.map((item) => (
              <div key={item.type} className="portal-action-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border p-4">
                <div className="flex min-w-0 flex-[1_1_10rem] items-center gap-3">
                  <FileTextIcon className="size-5 shrink-0 text-muted-foreground" />
                  <p className="text-sm font-medium">{item.label}</p>
                </div>
                <Button aria-label={`Заказать справку «${item.label}»`} onClick={() => {
                  setKind(item.type);
                  setOpen(true);
                }}>Заказать</Button>
              </div>
            ))}
            {catalog.error ? <p role="alert" className="text-destructive">Справочник недоступен</p> : !kind && <p>Нет доступных видов справок</p>}
          </CardContent>
        </Card>

        <Card className="p-5">
          <CardHeader className="px-0 pt-0">
            <CardTitle>Мои справки</CardTitle>
            <CardDescription>Статус заказов. Здесь указан выбранный способ получения.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 px-0" aria-busy={mine.orders.loading}>
            {mine.orders.loading && mine.orders.list.length === 0 && (
              <p role="status" className="text-sm text-muted-foreground">Загрузка…</p>
            )}
            {mine.orders.error && <p role="alert" className="text-sm text-destructive">Не удалось загрузить заказы. Обновите страницу.</p>}
            {!mine.orders.loading && !mine.orders.error && mine.orders.list.length === 0 && (
              <p className="text-sm text-muted-foreground">Заказов пока нет.</p>
            )}
            {mine.orders.list.map((o) => {
              const st = CERTIFICATE_STATUS[o.status];
              const canConfirm = o.status === CertificateOrderStatus.READY && o.deliveryMethod === "paper";
              return (
                <div key={o.id.toString()} className={`flex flex-col gap-1.5 rounded-2xl border p-4 ${canConfirm ? "portal-action-card" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-foreground">
                      Заказ №{o.id.toString()} · {catalog.label(o.type) ?? typeLabel(o.type)} · {o.deliveryMethod === "electronic" ? "Электронная справка" : `Бумажная копия · ${o.copies} экз.`}
                    </p>
                    <Badge variant={st.tone}>{st.label}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {o.taskNumber && `Заявка №${o.taskNumber} · `}Заказана {formatDate("datetime", o.createdAt)}
                    {o.readyAt && ` · готова ${formatDate("datetime", o.readyAt)}`}
                    {o.issuedAt && ` · выдана ${formatDate("datetime", o.issuedAt)}`}
                  </p>
                  <p className="text-sm">
                    {o.deliveryMethod === "electronic" && o.status === CertificateOrderStatus.READY ? "Электронная справка подготовлена." : st.hint}
                    {o.deliveryMethod !== "electronic" && o.status === CertificateOrderStatus.READY && o.faculty && ` Деканат: ${o.faculty}.`}
                  </p>
                  {canConfirm && (
                    <Button
                      size="sm"
                      disabled={mine.confirming !== undefined}
                      onClick={() => {
                        if (window.confirm(`Вы получили бумажную справку «${catalog.label(o.type) ?? typeLabel(o.type)}»? После подтверждения заказ будет закрыт.`)) {
                          void mine.confirmPickup(o.id);
                        }
                      }}
                    >
                      {mine.confirming === o.id ? "Подтверждаем…" : "Забрал справку"}
                    </Button>
                  )}
                  {o.status === CertificateOrderStatus.CANCELLED && o.cancelReason && (
                    <p className="text-sm text-destructive">Причина: {o.cancelReason}</p>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          {step === "loading" ? (
            <CommonLoadingOverlay
              title="Отправляем заказ..."
              description="Регистрируем заказ справки"
            />
          ) : step === "done" ? (
            <>
              <DialogHeader>
                <DialogTitle>{receipt ? `Заказ №${receipt.id} принят` : "Заказ принят"}</DialogTitle>
                <DialogDescription>
                  {receipt && `Статус «${CERTIFICATE_STATUS[receipt.status].label}». `}Следите за заказом в разделе «Мои справки».
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => handleOpenChange(false)}>Закрыть</Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Заказ справки</DialogTitle>
                <DialogDescription>Выберите вид справки и способ получения.</DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="certificate-kind">Тип справки</Label>
                  <Select value={String(kind)} onValueChange={(value) => setKind(Number(value) as FileGenerateType)}>
                    <SelectTrigger id="certificate-kind" className="w-full text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {catalog.active.map(item => <SelectItem key={item.type} value={String(item.type)}>{item.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                <fieldset className="flex flex-col gap-2 text-sm">
                  <legend className="mb-2 font-medium">Способ получения</legend>
                  {(["paper", "electronic"] as const).map(method => (
                    <label key={method} className="portal-action-row flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3">
                      <input type="radio" className="size-5 shrink-0 accent-brand" name="delivery" value={method} checked={delivery === method}
                        onChange={() => setDelivery(method)} />
                      {method === "paper" ? "Бумажная копия" : "Электронная справка"}
                    </label>
                  ))}
                </fieldset>

                {delivery === "paper" && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="certificate-copies">Количество экземпляров</Label>
                    <Input
                      id="certificate-copies"
                      type="number"
                      min={1}
                      max={10}
                      value={copies}
                      onChange={(event) => setCopies(Math.max(1, Number(event.target.value) || 1))}
                      className="w-24"
                    />
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => handleOpenChange(false)}>
                  Отмена
                </Button>
                <Button disabled={!kind} onClick={handleSubmit}>Отправить заявку</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </CommonWrapper>
  );
}
