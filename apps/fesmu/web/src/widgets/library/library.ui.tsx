import type { FC } from "react";
import { Link, generatePath } from "react-router-dom";
import { BookIcon, BookOpenTextIcon, ExternalLinkIcon, FileTextIcon, LinkIcon, PencilIcon, Trash2Icon } from "lucide-react";
import type { LibraryItem } from "@/features/library";
import { Can } from "@/features/access";
import { CommonModal } from "@/shared/components/modal";
import { CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { PermissionSection } from "@/shared/config/permissions";
import { ROUTE } from "@/shared/config/path";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import type { LibraryCatalogState } from "./library.fn";
import { itemHref } from "./library.lib";

export const LibraryFilters: FC<{ state: LibraryCatalogState }> = ({ state }) => (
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

/** «Продолжить чтение» — последние открытые издания и методички. */
export const LibraryContinue: FC<{ state: LibraryCatalogState }> = ({ state }) => {
    if (state.recent.length === 0) return null;
    return (
        <section className="mb-8">
            <h2 className="mb-3 text-lg font-semibold">Продолжить чтение</h2>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
                {state.recent.map((p) => (
                    <Link
                        key={`${p.kind}-${p.refId}`}
                        to={generatePath(p.kind === "manual" ? ROUTE.LIBRARY.MANUAL : ROUTE.LIBRARY.ITEM, { id: p.refId })}
                        className="portal-action-card flex min-w-0 flex-col gap-2 rounded-2xl border bg-card p-4 wrap-anywhere"
                    >
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            {p.kind === "manual" ? <BookOpenTextIcon className="size-3.5" /> : <BookIcon className="size-3.5" />}
                            {p.kind === "manual" ? "Методичка" : "Издание"}
                            <span className="ml-auto tabular-nums">{Math.round(p.percent)}%</span>
                        </div>
                        <div className="font-medium">{p.title}</div>
                        <div className="mt-auto h-1 rounded bg-muted">
                            <div className="h-full rounded bg-brand" style={{ width: `${p.percent}%` }} />
                        </div>
                    </Link>
                ))}
            </div>
        </section>
    );
};

const ItemIcon: FC<{ it: LibraryItem }> = ({ it }) => {
    const Icon = it.kind === "link" ? LinkIcon : it.file?.mimeType === "application/pdf" ? FileTextIcon : BookIcon;
    return (
        <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted text-brand">
            <Icon className="size-5" />
        </div>
    );
};

const formatOf = (it: LibraryItem) =>
    it.kind === "link" ? "Ссылка" : (it.file?.name.split(".").pop() ?? "").toUpperCase();

export const LibraryList: FC<{ state: LibraryCatalogState }> = ({ state }) => (
    <div className="grid grid-cols-1 gap-4 wrap-anywhere @min-[45rem]/page:grid-cols-2 @min-[66rem]/page:grid-cols-3">
        {state.visible.map((it) => (
            <article key={it.id} className="portal-action-card flex gap-3 min-w-0 rounded-2xl border bg-card p-4">
                <ItemIcon it={it} />
                <div className="min-w-0 flex-1">
                    <a
                        href={itemHref(it)}
                        target={it.kind === "link" ? "_blank" : undefined}
                        rel={it.kind === "link" ? "noreferrer noopener" : undefined}
                        className="font-semibold text-brand hover:underline"
                    >
                        {it.title}
                        {it.kind === "link" && <ExternalLinkIcon className="ml-1 inline size-3.5 text-muted-foreground" />}
                    </a>
                    <div className="mt-0.5 text-sm text-muted-foreground">
                        {[it.authors, it.publisher, it.year || ""].filter(Boolean).join(" · ")}
                    </div>
                    {it.description && <p className="mt-2 text-sm text-muted-foreground">{it.description}</p>}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        {it.discipline && <Badge variant="secondary">{it.discipline}</Badge>}
                        <Badge variant="outline">{formatOf(it)}</Badge>
                        <Can section={PermissionSection.LIBRARY}>
                            <div className="ml-auto flex flex-wrap gap-1">
                                <Button variant="ghost" size="icon" aria-label="Изменить" onClick={() => state.openEdit(it)}><PencilIcon /></Button>
                                <Button variant="ghost" size="icon" aria-label="Удалить" onClick={() => state.remove(it)}><Trash2Icon /></Button>
                            </div>
                        </Can>
                    </div>
                </div>
            </article>
        ))}
    </div>
);

export const LibraryItemFormModal: FC<{ state: LibraryCatalogState }> = ({ state }) => {
    const { form } = state;
    const v = form.input;
    const set = (patch: Partial<typeof v>) => form.setInput({ ...v, ...patch });
    return (
        <CommonModal
            open={form.open}
            onOpenChange={form.setOpen}
            title={form.editing ? "Издание" : "Новое издание"}
            description="Файл (PDF, EPUB, DOCX) откроется в читалке или будет доступен для скачивания; ссылка ведёт на внешний ресурс."
            className="sm:max-w-2xl"
        >
            <form
                className="grid gap-4"
                onSubmit={(e) => {
                    e.preventDefault();
                    form.save();
                }}
            >
                {!form.editing && (
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" aria-pressed={v.kind === "file"} variant={v.kind === "file" ? "default" : "outline"} onClick={() => set({ kind: "file" })}>Файл</Button>
                        <Button type="button" aria-pressed={v.kind === "link"} variant={v.kind === "link" ? "default" : "outline"} onClick={() => set({ kind: "link" })}>Ссылка</Button>
                    </div>
                )}
                <div className="grid gap-1.5">
                    <Label htmlFor="library-title">Название</Label>
                    <Input id="library-title" value={v.title} onChange={(e) => set({ title: e.target.value })} required />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-authors">Авторы</Label>
                        <Input id="library-authors" value={v.authors} onChange={(e) => set({ authors: e.target.value })} placeholder="Сапин М. Р., Билич Г. Л." />
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-discipline">Дисциплина</Label>
                        <Input id="library-discipline" value={v.discipline} onChange={(e) => set({ discipline: e.target.value })} list="library-disciplines" placeholder="Анатомия" />
                        <datalist id="library-disciplines">{state.disciplines.map((d) => <option key={d} value={d} />)}</datalist>
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-publisher">Издательство</Label>
                        <Input id="library-publisher" value={v.publisher} onChange={(e) => set({ publisher: e.target.value })} />
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-year">Год</Label>
                        <Input id="library-year" type="number" value={v.year || ""} onChange={(e) => set({ year: Number(e.target.value) || 0 })} min={1800} max={2100} />
                    </div>
                </div>
                <div className="grid gap-1.5">
                    <Label htmlFor="library-description">Описание</Label>
                    <Textarea id="library-description" rows={3} value={v.description} onChange={(e) => set({ description: e.target.value })} />
                </div>
                {v.kind === "link" ? (
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-url">Ссылка</Label>
                        <Input id="library-url" type="url" value={v.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://…" required />
                    </div>
                ) : (
                    <div className="grid gap-1.5">
                        <Label htmlFor="library-file">{form.editing?.file ? `Файл: ${form.editing.file.name} — выберите новый, чтобы заменить` : "Файл"}</Label>
                        <Input id="library-file" type="file" accept=".pdf,.epub,.docx" onChange={(e) => form.setFile(e.target.files?.[0])} required={!form.editing} />
                    </div>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => form.setOpen(false)}>Отмена</Button>
                    <Button type="submit" disabled={form.saving}>{form.saving ? "Сохраняем…" : "Сохранить"}</Button>
                </div>
            </form>
        </CommonModal>
    );
};
