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

import { useCatalog } from "@/features/certificate/use-catalog";
import { typeLabel } from "@/widgets/certificate-journal/certificate-journal.fn";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { CERTIFICATE_STATUS, useMyCertificates } from "@/features/certificate/certificate.fn";
import { formatDate } from "@/features/utils/date";
import { useLoadUser } from "@/features/provider/user.provider";
import { CommonWrapper } from "@/shared/components/wrapper";

import { PersonDetails } from "@/shared/components/person";
import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Link } from "react-router-dom";
import { ENV } from "@/shared/config/env";
import { ROUTE } from "@/shared/config/path";
import { CertificateOrderDialog } from "@/features/certificate/certificate-order-dialog";
import type { Kind } from "@/features/certificate/use-catalog";

export function StudentCabinet() {
  const { profile, student, status } = useLoadUser();
  const mine = useMyCertificates();
  const catalog = useCatalog(!ENV.LOCAL_TASKS);
  const [chosen, choose] = useState<Kind>();

  useEffect(() => {
    if (!ENV.LOCAL_TASKS && status === "ready") void mine.fetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  if (status !== "ready" || !profile) return null;

  const fullName = [profile.lastName, profile.firstName].filter(Boolean).join(" ");
  const initials = `${profile.lastName[0] ?? ""}${profile.firstName[0] ?? ""}`.toUpperCase();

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

        {!ENV.LOCAL_TASKS && (
          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Заказ справок</CardTitle>
              <CardDescription>Выберите вид справки, затем укажите способ получения.</CardDescription>
            </CardHeader>
            <CardContent className="portal-pair px-0">
              {catalog.active.map((item) => (
                <div
                  key={item.type}
                  className="portal-action-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
                >
                  <div className="flex min-w-0 flex-[1_1_10rem] items-center gap-3">
                    <FileTextIcon className="size-5 shrink-0 text-muted-foreground" />
                    <p className="text-sm font-medium">{item.label}</p>
                  </div>
                  <Button aria-label={`Заказать справку «${item.label}»`} onClick={() => choose(item)}>
                    Заказать
                  </Button>
                </div>
              ))}
              {catalog.error ? (
                <p role="alert" className="text-destructive">
                  Справочник недоступен
                </p>
              ) : (
                !catalog.active.length && <p>Нет доступных видов справок</p>
              )}
            </CardContent>
          </Card>
        )}

        {ENV.LOCAL_TASKS ? (
          <Button asChild variant="outline" className="w-fit">
            <Link to={ROUTE.MY_TASKS}>Перейти в «Мои заявки»</Link>
          </Button>
        ) : (
          <Card className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Мои справки</CardTitle>
              <CardDescription>Статус заказов. Здесь указан выбранный способ получения.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 px-0" aria-busy={mine.orders.loading}>
              {mine.orders.loading && mine.orders.list.length === 0 && (
                <p role="status" className="text-sm text-muted-foreground">
                  Загрузка…
                </p>
              )}
              {mine.orders.error && (
                <p role="alert" className="text-sm text-destructive">
                  Не удалось загрузить заказы. Обновите страницу.
                </p>
              )}
              {!mine.orders.loading && !mine.orders.error && mine.orders.list.length === 0 && (
                <p className="text-sm text-muted-foreground">Заказов пока нет.</p>
              )}
              {mine.orders.list.map((o) => {
                const st = CERTIFICATE_STATUS[o.status];
                const canConfirm = o.status === CertificateOrderStatus.READY && o.deliveryMethod === "paper";
                return (
                  <div
                    key={o.id.toString()}
                    className={`flex flex-col gap-1.5 rounded-2xl border p-4 ${canConfirm ? "portal-action-card" : ""}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-foreground">
                        Заказ №{o.id.toString()} · {catalog.label(o.type) ?? typeLabel(o.type)} ·{" "}
                        {o.deliveryMethod === "electronic"
                          ? "Электронная справка"
                          : `Бумажная копия · ${o.copies} экз.`}
                      </p>
                      <Badge variant={st.tone}>{st.label}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {o.taskNumber && `Заявка №${o.taskNumber} · `}Заказана {formatDate("datetime", o.createdAt)}
                      {o.readyAt && ` · готова ${formatDate("datetime", o.readyAt)}`}
                      {o.issuedAt && ` · выдана ${formatDate("datetime", o.issuedAt)}`}
                    </p>
                    <p className="text-sm">
                      {o.deliveryMethod === "electronic" && o.status === CertificateOrderStatus.READY
                        ? "Электронная справка подготовлена."
                        : st.hint}
                      {o.deliveryMethod !== "electronic" &&
                        o.status === CertificateOrderStatus.READY &&
                        o.faculty &&
                        ` Деканат: ${o.faculty}.`}
                    </p>
                    {canConfirm && (
                      <Button
                        size="sm"
                        disabled={mine.confirming !== undefined}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Вы получили бумажную справку «${catalog.label(o.type) ?? typeLabel(o.type)}»? После подтверждения заказ будет закрыт.`,
                            )
                          ) {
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
        )}
      </div>

      {chosen && (
        <CertificateOrderDialog
          items={catalog.active}
          initial={chosen}
          onOrdered={ENV.LOCAL_TASKS ? undefined : () => void mine.fetch()}
          onClose={() => choose(undefined)}
        />
      )}
    </CommonWrapper>
  );
}
