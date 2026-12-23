import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { CommonWrapper } from "@/shared/components/wrapper";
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
    <CommonWrapper title="Контент клиники" styleChildren="space-y-4">
      <form
        key={String(edit?.id)}
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
        className="portal-pair rounded-2xl border p-4 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1 [&_label]:text-sm [&_label]:font-medium"
      >
        <label>Заголовок *
          <Input required defaultValue={edit?.title} name="title" />
        </label>
        <label>Коллекция *
          <Input required defaultValue={edit?.collection} name="collection" />
        </label>
        <label>Адрес записи латиницей *
          <Input required defaultValue={edit?.slug} pattern="[a-z0-9][a-z0-9\-]*" name="slug" />
        </label>
        <label>Порядок
          <Input type="number" defaultValue={edit?.sortOrder ?? 0} name="sort" />
        </label>
        <label className="col-span-full">Содержимое JSON
          <Textarea className="min-h-40 font-mono" rows={6} name="json" defaultValue={edit?.dataJson ?? "{}"} />
        </label>
        <div className="col-span-full flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy}>
            {edit ? "Сохранить изменения" : "Создать черновик"}
          </Button>
          {edit && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => setEdit(undefined)}>
              Отмена
            </Button>
          )}
          <span className="text-sm text-muted-foreground">* Обязательные поля</span>
        </div>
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
            <Button variant="outline" disabled={busy} onClick={() => setEdit(entry)}>
              Изменить
            </Button>
            <Button variant="outline"
              disabled={busy}
              onClick={() =>
                void apply(() => client.contentPublish({ id: entry.id, published: !published }))
              }
            >
              {published ? "Снять с публикации" : "Опубликовать"}
            </Button>
            <Button
              variant="destructive"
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
            </Button>
          </div>
        );
      })}
    </CommonWrapper>
  );
}
