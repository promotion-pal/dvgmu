"use client";

import { createClient } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";
import { ContentStatus } from "@fesmu/contract/control/entity/content.entity_pb";
import type { ContentEntry } from "@fesmu/contract/control/entity/content.entity_pb";
import { ContentService } from "@fesmu/contract/control/service/content.service_pb";
import { ArrowDownToLine, FilePlus2, LogOut, Newspaper, Pencil, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ENV } from "@/shared/config/env";

const collections = [
  ["news", "Новости"],
  ["doctors", "Врачи"],
  ["services", "Услуги"],
  ["programs", "Программы"],
  ["documents", "Документы"],
  ["faq", "Вопросы и ответы"],
  ["insurance", "Страховые организации"],
  ["oversight", "Контролирующие органы"],
  ["reviews", "Отзывы"],
  ["vacancies", "Вакансии"],
] as const;

const transport = createGrpcWebTransport({
  baseUrl: ENV.CONTROL,
  fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
});
const client = createClient(ContentService, transport);

type EditForm = { id: bigint; slug: string; title: string; dataJson: string; sortOrder: string };
const emptyForm = (): EditForm => ({ id: BigInt(0), slug: "", title: "", dataJson: "{}", sortOrder: "0" });

export default function ManagementPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [collection, setCollection] = useState<string>("news");
  const [entries, setEntries] = useState<ContentEntry[]>([]);
  const [form, setForm] = useState<EditForm>(emptyForm);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const collectionTitle = useMemo(
    () => collections.find(([value]) => value === collection)?.[1] ?? collection,
    [collection],
  );

  const loadEntries = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await client.contentList({ collection });
      setEntries(response.entries);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось загрузить записи");
    } finally {
      setLoading(false);
    }
  }, [collection]);

  useEffect(() => {
    let active = true;
    fetch(`${ENV.AUTH}/v1/auth/session`, { credentials: "include" })
      .then((response) => { if (active) setAuthenticated(response.ok); })
      .catch(() => { if (active) setAuthenticated(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (authenticated) void loadEntries();
  }, [authenticated, loadEntries]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${ENV.AUTH}/v1/auth/token`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Не удалось войти");
      setPassword("");
      setAuthenticated(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await fetch(`${ENV.AUTH}/v1/auth/logout`, { method: "POST", credentials: "include" });
    setAuthenticated(false);
    setEntries([]);
    setForm(emptyForm());
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      JSON.parse(form.dataJson);
      await client.contentSave({
        id: form.id,
        collection,
        slug: form.slug,
        title: form.title,
        dataJson: form.dataJson,
        sortOrder: Number(form.sortOrder) || 0,
      });
      setNotice("Изменения сохранены. Статус публикации сохранён; его можно изменить в списке.");
      setForm(emptyForm());
      await loadEntries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить запись");
    }
  }

  function editEntry(entry: ContentEntry) {
    setForm({ id: entry.id, slug: entry.slug, title: entry.title, dataJson: entry.dataJson, sortOrder: String(entry.sortOrder) });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function publishEntry(entry: ContentEntry) {
    setError("");
    try {
      const published = entry.status !== ContentStatus.PUBLISHED;
      await client.contentPublish({ id: entry.id, published });
      setNotice(published ? "Запись опубликована." : "Запись возвращена в черновики.");
      await loadEntries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось изменить публикацию");
    }
  }

  async function deleteEntry(entry: ContentEntry) {
    if (!window.confirm(`Удалить «${entry.title}»?`)) return;
    setError("");
    try {
      await client.contentDelete({ id: entry.id });
      setNotice("Запись удалена.");
      if (form.id === entry.id) setForm(emptyForm());
      await loadEntries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось удалить запись");
    }
  }

  if (!authenticated) {
    return (
      <main className="min-h-[65vh] bg-muted/40 px-4 py-16 sm:py-24">
        <form onSubmit={login} className="mx-auto max-w-md rounded-3xl border border-border bg-card p-7 shadow-xl shadow-foreground/5 sm:p-9">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Newspaper className="h-6 w-6" /></span>
          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-primary">Служебный раздел</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Управление сайтом</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">Войдите с учётной записью ДВГМУ. Доступ к публикациям проверяется по разрешениям MDM.</p>
          <label className="mt-7 block text-sm font-medium">Электронная почта<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3 outline-none focus:border-primary" /></label>
          <label className="mt-4 block text-sm font-medium">Пароль<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3 outline-none focus:border-primary" /></label>
          {error && <p role="alert" className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          <button disabled={loading} className="mt-6 w-full rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60">{loading ? "Входим…" : "Войти"}</button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-[70vh] bg-muted/35 px-4 py-10 sm:px-6 sm:py-14">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Контент клиники</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Управление сайтом</h1>
            <p className="mt-2 text-muted-foreground">Новости, врачи, услуги и другие разделы KSM</p>
          </div>
          <button onClick={() => void logout()} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm font-semibold hover:bg-muted"><LogOut className="h-4 w-4" />Выйти</button>
        </div>

        {error && <p role="alert" className="mt-6 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">{error.includes("PermissionDenied") || error.toLowerCase().includes("permission") ? "У вашей учётной записи нет разрешения управлять контентом поликлиники. Обратитесь к администратору MDM." : error}</p>}
        {notice && <p role="status" className="mt-6 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm text-primary">{notice}</p>}

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <form onSubmit={saveEntry} className="h-fit rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-7">
            <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-semibold">{form.id ? "Редактировать запись" : "Новая запись"}</h2><button type="button" onClick={() => setForm(emptyForm())} className="inline-flex items-center gap-2 text-sm font-medium text-primary"><FilePlus2 className="h-4 w-4" />Очистить</button></div>
            <label className="mt-6 block text-sm font-medium">Раздел<select value={collection} onChange={(event) => { setCollection(event.target.value); setForm(emptyForm()); }} className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3">{collections.map(([value, title]) => <option value={value} key={value}>{title}</option>)}</select></label>
            <label className="mt-4 block text-sm font-medium">Заголовок<input required maxLength={300} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3" /></label>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_8rem]">
              <label className="block text-sm font-medium">Slug<input required pattern="[a-z0-9][a-z0-9-]{0,179}" value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} placeholder="novost-kliniki" className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3" /></label>
              <label className="block text-sm font-medium">Порядок<input type="number" value={form.sortOrder} onChange={(event) => setForm({ ...form, sortOrder: event.target.value })} className="mt-2 w-full rounded-xl border border-input bg-background px-4 py-3" /></label>
            </div>
            <label className="mt-4 block text-sm font-medium">Данные раздела · JSON<textarea required rows={13} spellCheck={false} value={form.dataJson} onChange={(event) => setForm({ ...form, dataJson: event.target.value })} className="mt-2 w-full resize-y rounded-xl border border-input bg-background px-4 py-3 font-mono text-xs leading-5" /></label>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">Для новости можно хранить summary, body, date и image; для врача — position, group, category, degree и title.</p>
            <div className="mt-5 flex flex-wrap gap-3"><button disabled={loading} className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"><ArrowDownToLine className="h-4 w-4" />Сохранить черновик</button>{form.id > BigInt(0) && <button type="button" onClick={() => setForm(emptyForm())} className="rounded-full border border-border px-5 py-3 text-sm font-semibold hover:bg-muted">Отмена</button>}</div>
          </form>

          <section className="rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{entries.length} записей</p><h2 className="mt-1 text-xl font-semibold">{collectionTitle}</h2></div><button onClick={() => void loadEntries()} disabled={loading} className="rounded-full border border-border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-60">Обновить</button></div>
            <div className="mt-5 divide-y divide-border">
              {entries.map((entry) => {
                const published = entry.status === ContentStatus.PUBLISHED;
                return <article key={entry.id.toString()} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{entry.title}</h3><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${published ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{published ? "Опубликовано" : "Черновик"}</span></div><p className="mt-1 truncate text-xs text-muted-foreground">/{collection}/{entry.slug}</p></div><div className="flex items-center gap-2"><button title={published ? "Снять с публикации" : "Опубликовать"} onClick={() => void publishEntry(entry)} className="inline-flex h-9 items-center gap-2 rounded-full border border-primary/20 px-3 text-xs font-semibold text-primary hover:bg-primary/5"><Send className="h-3.5 w-3.5" />{published ? "Снять" : "Опубликовать"}</button><button title="Редактировать" onClick={() => editEntry(entry)} className="grid h-9 w-9 place-items-center rounded-full border border-border hover:bg-muted"><Pencil className="h-4 w-4" /></button><button title="Удалить" onClick={() => void deleteEntry(entry)} className="grid h-9 w-9 place-items-center rounded-full border border-border text-destructive hover:bg-destructive/5"><Trash2 className="h-4 w-4" /></button></div></article>;
              })}
              {!loading && entries.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">В разделе пока нет записей</p>}
              {loading && <p className="py-10 text-center text-sm text-muted-foreground">Загрузка…</p>}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
