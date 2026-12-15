import { useState } from "react";
import { CommonServiceError } from "@/shared/components/state";
import { useRemoteList } from "./shared/lib/remote-list.fn";
import { createClient } from "@connectrpc/connect";
import { connectTransport } from "@/shared/config/api";
import { ContentService } from "@fesmu/contract/fesmu/campus/control/service/content.service_pb";
import {
  ContentStatus,
  type ContentEntry,
} from "@fesmu/contract/fesmu/campus/control/entity/content.entity_pb";

const client = createClient(ContentService, connectTransport);

async function fetchEntries(signal: AbortSignal) {
  return (await client.contentList({}, { signal })).entries;
}

export default function Clinic() {
  const { items: entries, loading, error, reload } = useRemoteList(fetchEntries);
  const [edit, setEdit] = useState<ContentEntry>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function apply(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      reload();
      setMessage("Изменения сохранены");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось выполнить операцию");
    } finally {
      setBusy(false);
    }
  }
  const save = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    void apply(async () => {
      await client.contentSave({
        id: edit?.id,
        title: read("title"),
        collection: read("collection"),
        slug: read("slug"),
        sortOrder: Number(read("sort")),
        dataJson: read("json"),
      });
      setEdit(undefined);
      form.reset();
    });
  };
  return (
    <main className="mx-auto grid max-w-5xl gap-5 p-6">
      <h1 className="text-2xl font-semibold">Контент клиники</h1>
      <form
        key={String(edit?.id)}
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
        className="grid gap-3 rounded-xl border p-5 sm:grid-cols-2 [&_input]:rounded [&_input]:border [&_input]:p-2"
      >
        <input required defaultValue={edit?.title} placeholder="Заголовок" name="title" />
        <input required defaultValue={edit?.collection} placeholder="Коллекция" name="collection" />
        <input
          required
          defaultValue={edit?.slug}
          placeholder="Адрес записи латиницей"
          pattern="[a-z0-9][a-z0-9\-]*"
          name="slug"
        />
        <input type="number" aria-label="Порядок" defaultValue={edit?.sortOrder ?? 0} name="sort" />
        <textarea
          className="rounded border p-2 font-mono sm:col-span-2"
          rows={6}
          aria-label="Содержимое JSON"
          name="json"
          defaultValue={edit?.dataJson ?? "{}"}
        />
        <button className="rounded bg-primary p-2 text-primary-foreground" disabled={busy}>
          {edit ? "Сохранить изменения" : "Создать черновик"}
        </button>
        {edit && (
          <button type="button" disabled={busy} onClick={() => setEdit(undefined)}>
            Отмена
          </button>
        )}
      </form>
      <p role="status">{message}</p>
      {loading && <p role="status">Загружаем записи…</p>}
      {error && <CommonServiceError service="клиники" onRetry={reload} />}
      {!loading && entries.map((entry) => {
        const published = entry.status === ContentStatus.PUBLISHED;
        return (
          <div key={entry.id} className="flex flex-wrap items-center gap-4 border-b pb-3 text-sm">
            <span className="mr-auto">
              <strong>{entry.title}</strong> · {entry.collection}/{entry.slug}
            </span>
            <button disabled={busy} onClick={() => setEdit(entry)}>
              Изменить
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void apply(() => client.contentPublish({ id: entry.id, published: !published }))
              }
            >
              {published ? "Снять с публикации" : "Опубликовать"}
            </button>
            <button
              className="text-red-700 dark:text-red-300"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Удалить запись?"))
                  void apply(async () => {
                    await client.contentDelete({ id: entry.id });
                    if (entry.id === edit?.id) setEdit(undefined);
                  });
              }}
            >
              Удалить
            </button>
          </div>
        );
      })}
    </main>
  );
}
