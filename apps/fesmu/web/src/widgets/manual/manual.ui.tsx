import type { FC } from "react";
import { Link, generatePath } from "react-router-dom";
import { BookOpenTextIcon, PencilIcon } from "lucide-react";
import type { Manual, ManualCard } from "@/features/library";
import { Can } from "@/features/access";
import { CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonModal } from "@/shared/components/modal";
import { PermissionSection } from "@/shared/config/permissions";
import { ROUTE } from "@/shared/config/path";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import type { ManualListState } from "./manual.fn";
import { STATUS_LABEL, manualMeta } from "./manual.lib";


export const ManualStatusBadge: FC<{ manual: Pick<Manual, "status" | "draftChanged"> }> = ({ manual }) => (
    <span className="flex flex-wrap gap-1">
        <Badge variant={manual.status === "published" ? "default" : manual.status === "archived" ? "outline" : "secondary"}>{STATUS_LABEL[manual.status]}</Badge>
        {manual.status !== "draft" && manual.draftChanged && <Badge variant="outline">Есть неопубликованные правки</Badge>}
    </span>
);


export const ManualFilters: FC<{ state: ManualListState }> = ({ state }) => (
    <>
        <CommonSearchInput value={state.query} onChange={state.setQuery} placeholder="Название, автор…" />
        <CommonFilterSelect
            label="Дисциплина"
            value={state.discipline}
            onChange={state.setDiscipline}
            allLabel="Все дисциплины"
            options={state.disciplines.map((d) => ({ value: d, label: d }))}
        />
    </>
);

/** readPath — куда ведёт «Читать»: в кабинете или на открытой странице. */
export const ManualList: FC<{ state: ManualListState; readPath?: string }> = ({ state, readPath = ROUTE.LIBRARY.MANUAL }) => (
    <div className="space-y-8">
        {state.groups.map(([discipline, list]) => (
            <section key={discipline}>
                <h2 className="mb-3 text-lg font-semibold">{discipline}</h2>
                <div className="grid grid-cols-1 gap-4 wrap-anywhere @min-[45rem]/page:grid-cols-2 @min-[66rem]/page:grid-cols-3">
                    {list.map((m) => (
                        <article key={m.id} className="portal-action-card flex flex-col min-w-0 rounded-2xl border bg-card p-4">
                            <div className="flex items-start gap-3">
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-brand">
                                    <BookOpenTextIcon className="size-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <h3 className="font-semibold">{m.title}</h3>
                                    <div className="text-sm text-muted-foreground">{manualMeta(m)}</div>
                                    {m.authors && <div className="mt-0.5 text-sm text-muted-foreground">{m.authors}</div>}
                                </div>
                            </div>
                            {m.annotation && <p className="mt-3 text-sm text-muted-foreground">{m.annotation}</p>}
                            <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                                <Can section={PermissionSection.MANUALS}>
                                    <ManualStatusBadge manual={m} />
                                </Can>
                                <div className="ml-auto flex flex-wrap gap-2">
                                    <Can section={PermissionSection.MANUALS}>
                                        <Button variant="outline" asChild>
                                            <Link to={generatePath(ROUTE.LIBRARY.MANUAL_EDIT, { id: m.id })}><PencilIcon />Править</Link>
                                        </Button>
                                    </Can>
                                    {m.status === "published" && (
                                        <Button asChild>
                                            <Link to={generatePath(readPath, { id: m.id })}>Читать</Link>
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </article>
                    ))}
                </div>
            </section>
        ))}
    </div>
);

/** Поля карточки методички — в окне создания и в редакторе. */
export const ManualCardFields: FC<{ card: ManualCard; onChange: (card: ManualCard) => void; disciplines: string[] }> = ({ card, onChange, disciplines }) => {
    const set = (patch: Partial<ManualCard>) => onChange({ ...card, ...patch });
    return (
        <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                    <Label htmlFor="manual-discipline">Дисциплина</Label>
                    <Input id="manual-discipline" value={card.discipline} onChange={(e) => set({ discipline: e.target.value })} list="manual-disciplines" placeholder="Анатомия человека" required />
                    <datalist id="manual-disciplines">{disciplines.map((d) => <option key={d} value={d} />)}</datalist>
                </div>
                <div className="grid gap-1.5">
                    <Label htmlFor="manual-specialty">Специальность</Label>
                    <Input id="manual-specialty" value={card.specialty} onChange={(e) => set({ specialty: e.target.value })} placeholder="Лечебное дело" />
                </div>
            </div>
            <div className="grid gap-1.5">
                <Label htmlFor="manual-title">Название</Label>
                <Input id="manual-title" value={card.title} onChange={(e) => set({ title: e.target.value })} placeholder="Методические указания к практическим занятиям" required />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-1.5">
                    <Label htmlFor="manual-course">Курс</Label>
                    <Input id="manual-course" type="number" min={1} max={6} value={card.course || ""} onChange={(e) => set({ course: Number(e.target.value) || 0 })} />
                </div>
                <div className="grid gap-1.5">
                    <Label htmlFor="manual-semester">Семестр</Label>
                    <Input id="manual-semester" type="number" min={1} max={12} value={card.semester || ""} onChange={(e) => set({ semester: Number(e.target.value) || 0 })} />
                </div>
                <div className="grid gap-1.5">
                    <Label htmlFor="manual-authors">Авторы</Label>
                    <Input id="manual-authors" value={card.authors} onChange={(e) => set({ authors: e.target.value })} />
                </div>
            </div>
            <div className="grid gap-1.5">
                <Label htmlFor="manual-annotation">Аннотация</Label>
                <Textarea id="manual-annotation" rows={3} value={card.annotation} onChange={(e) => set({ annotation: e.target.value })} />
            </div>
        </div>
    );
};

export const ManualCreateModal: FC<{ state: ManualListState; onCreated: (id: string) => void }> = ({ state, onCreated }) => {
    const f = state.createForm;
    return (
        <CommonModal open={f.open} onOpenChange={f.setOpen} title="Новая методичка" description="Карточку можно поправить позже; темы и блоки — в редакторе." className="sm:max-w-2xl">
            <form
                className="grid gap-4"
                onSubmit={async (e) => {
                    e.preventDefault();
                    const id = await state.create();
                    if (id) onCreated(id);
                }}
            >
                <ManualCardFields card={f.card} onChange={f.setCard} disciplines={state.disciplines} />
                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => f.setOpen(false)}>Отмена</Button>
                    <Button type="submit" disabled={f.saving}>{f.saving ? "Создаём…" : "Создать и открыть редактор"}</Button>
                </div>
            </form>
        </CommonModal>
    );
};
