import type { FC, ReactNode } from "react";
import { FormProvider } from "react-hook-form";
import { ClipboardListIcon, Trash2Icon } from "lucide-react";
import { PromDateField, PromFieldInput, PromFieldSelect, PromFieldTextArea } from "@/features/lib/form";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { DAY_OPTIONS, SUBJ_TYPE_OPTIONS } from "./schedule-collect.schema";
import type { ScheduleCollectEntry } from "./schedule-collect.schema";
import { useScheduleCollect } from "./schedule-collect.fn";

const Section: FC<{ title: string; description?: string; children: ReactNode }> = ({ title, description, children }) => (
    <Card className="@container p-4 wrap-anywhere">
        <CardHeader className="px-0 pt-0">
            <CardTitle>{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="px-0">
            <div className="grid grid-cols-1 gap-4 @min-[45rem]:grid-cols-2 @min-[66rem]:grid-cols-3
                [&>div:has(textarea)]:col-span-full [&>[data-slot=field]]:gap-1 [&_[data-slot=field-label]]:mb-0
                [&_input]:placeholder:text-muted-foreground [&_textarea]:placeholder:text-muted-foreground">
                {children}
            </div>
        </CardContent>
    </Card>
);

type Collect = ReturnType<typeof useScheduleCollect>;

const ScheduleCollectForm: FC<{ collect: Collect }> = ({ collect }) => {
    const { form, handleSubmit, submitting } = collect;

    return (
        <FormProvider {...form}>
            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
                <Section title="Занятие" description="Время и место проведения — день недели определится по дате.">
                    <PromFieldInput required name="les" label="Номер занятия (пары)" placeholder="1" allowedPattern={/^\d*$/} />
                    <PromFieldInput required name="aud" label="Аудитория" placeholder="312" />
                    <PromDateField name="date" label="Дата занятия" />
                </Section>

                <Section title="Преподаватель и дисциплина" description="Кто ведёт занятие и по какому предмету.">
                    <PromFieldInput required name="namePosition" label="Должность преподавателя" placeholder="доцент" />
                    <PromFieldInput required name="nameLastName" label="Фамилия преподавателя" placeholder="Иванов" />
                    <PromFieldInput required name="nameFirstName" label="Имя преподавателя" placeholder="Иван" />
                    <PromFieldInput name="nameMiddleName" label="Отчество преподавателя" placeholder="Иванович" />
                    <PromFieldInput required name="subject" label="Дисциплина" placeholder="Анатомия" />
                    <PromFieldSelect name="subjType" label="Вид занятия *" options={SUBJ_TYPE_OPTIONS} placeholder="Выберите вид занятия" />
                    <PromFieldTextArea name="themas" label="Тема занятия" placeholder="Необязательно" rows={2} />
                </Section>

                <Section title="Замена преподавателя" description="Заполняйте только если занятие проводит замещающий преподаватель.">
                    <PromFieldInput name="substitutionPosition" label="Должность замещающего" placeholder="Необязательно" />
                    <PromFieldInput name="substitutionLastName" label="Фамилия замещающего" placeholder="Необязательно" />
                    <PromFieldInput name="substitutionFirstName" label="Имя замещающего" placeholder="Необязательно" />
                    <PromFieldInput name="substitutionMiddleName" label="Отчество замещающего" placeholder="Необязательно" />
                    <PromFieldInput name="substitutionSubject" label="Дисциплина замены" placeholder="Необязательно" />
                    <PromFieldSelect
                        name="substitutionSubjType"
                        label="Вид занятия замены"
                        options={SUBJ_TYPE_OPTIONS}
                        placeholder="Необязательно"
                    />
                    <PromFieldTextArea name="substitutionThemas" label="Тема занятия замены" placeholder="Необязательно" rows={2} />
                </Section>

                <div className="flex justify-end">
                    <Button type="submit" disabled={submitting}>
                        {submitting ? "Сохранение…" : "Добавить запись"}
                    </Button>
                </div>
            </form>
        </FormProvider>
    );
};

const dayLabel = (day: number) => DAY_OPTIONS.find((option) => option.value === day)?.label ?? day;

const SubmittedRow: FC<{ entry: ScheduleCollectEntry; onRemove: () => void }> = ({ entry, onRemove }) => (
    <TableRow>
        <TableCell className="font-medium">{entry.date}</TableCell>
        <TableCell>{dayLabel(entry.day)}</TableCell>
        <TableCell>{entry.les}</TableCell>
        <TableCell>{entry.aud}</TableCell>
        <TableCell>{entry.subject}</TableCell>
        <TableCell>{entry.subjType}</TableCell>
        <TableCell>{entry.name}</TableCell>
        <TableCell>
            {entry.substitutionName ? <Badge variant="secondary">{entry.substitutionName}</Badge> : <span className="text-muted-foreground">—</span>}
        </TableCell>
        <TableCell>
            <button
                type="button"
                aria-label={`Убрать из списка · ${entry.subject}, ${entry.date}`}
                title="Убрать из списка (запись в расписании останется)"
                onClick={onRemove}
                className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
                <Trash2Icon className="size-4" />
            </button>
        </TableCell>
    </TableRow>
);

const ScheduleCollectSubmissions: FC<{ collect: Collect }> = ({ collect }) => {
    const { submitted, removeSubmitted, clearSubmitted } = collect;

    return (
        <Card className="@container p-4 wrap-anywhere">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 px-0 pt-0">
                <div>
                    <CardTitle>Заполнено в этом сеансе</CardTitle>
                    <CardDescription>Список того, что вы уже отправили — для проверки перед закрытием страницы.</CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{submitted.length}</Badge>
                    {submitted.length > 0 && (
                        <Button type="button" variant="outline" size="sm" onClick={clearSubmitted}>
                            Очистить список
                        </Button>
                    )}
                </div>
            </CardHeader>
            <CardContent className="px-0">
                {submitted.length === 0 ? (
                    <Empty className="rounded-xl border border-dashed">
                        <EmptyHeader>
                            <EmptyMedia variant="icon">
                                <ClipboardListIcon />
                            </EmptyMedia>
                            <EmptyTitle>Пока ничего не отправлено</EmptyTitle>
                            <EmptyDescription>Заполните форму выше и нажмите «Добавить запись» — она появится здесь.</EmptyDescription>
                        </EmptyHeader>
                    </Empty>
                ) : (
                    <Table aria-label="Заполнено в этом сеансе">
                        <TableHeader>
                            <TableRow>
                                <TableHead>Дата</TableHead>
                                <TableHead>День</TableHead>
                                <TableHead>Пара</TableHead>
                                <TableHead>Аудитория</TableHead>
                                <TableHead>Дисциплина</TableHead>
                                <TableHead>Вид</TableHead>
                                <TableHead>Преподаватель</TableHead>
                                <TableHead>Замена</TableHead>
                                <TableHead aria-label="Действия" />
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {submitted.map((entry) => (
                                <SubmittedRow key={entry.id} entry={entry} onRemove={() => removeSubmitted(entry.id)} />
                            ))}
                        </TableBody>
                    </Table>
                )}
            </CardContent>
        </Card>
    );
};

const ScheduleCollectPanel: FC = () => {
    const collect = useScheduleCollect();

    return (
        <div className="flex flex-col gap-6">
            <ScheduleCollectForm collect={collect} />
            <ScheduleCollectSubmissions collect={collect} />
        </div>
    );
};

export { ScheduleCollectPanel, ScheduleCollectForm, ScheduleCollectSubmissions };
