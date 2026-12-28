import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import type { ListTaskApplicantsResponse } from "@fesmu/contract/tasks/service/task_service_pb";
import { useEffect, useId, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { taskCallOptions, taskClient } from "./api";

const selectClass = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-base focus-visible:ring-2 focus-visible:ring-ring";

export function TaskIntakeFields({ serviceId, fieldError, selected, setSelected, initialChannel, initialReceivedAt }: {
  serviceId: bigint;
  fieldError?: { fieldName?: string; message: string };
  selected: string;
  setSelected: (uuid: string) => void;
  initialChannel?: string;
  initialReceivedAt?: Timestamp;
}) {
  const errorId = useId();
  function errorProps(name: string) {
    return fieldError?.fieldName === name ? { "aria-invalid": true, "aria-describedby": errorId } : {};
  }
  function errorMessage(name: string) {
    return fieldError?.fieldName === name && (
      <span id={errorId} role="alert" className="text-sm text-destructive">{fieldError.message}</span>
    );
  }
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ query: string; data?: ListTaskApplicantsResponse }>();
  const term = query.trim().replace(/\s+/gu, " ");
  const searchable = Array.from(term).length >= 2;
  const results = result?.query === term ? result.data : undefined;
  const error = result?.query === term && !result.data;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      taskClient.listTaskApplicants(
        { serviceId, query: term }, { ...taskCallOptions, signal: controller.signal },
      ).then(
        (data) => { if (!controller.signal.aborted) setResult({ query: term, data }); },
        () => { if (!controller.signal.aborted) setResult({ query: term }); },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [serviceId, term, searchable, attempt]);

  return (
    <div className="grid min-w-0 gap-3 rounded-xl border p-3">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        Поиск сотрудника
        <Input type="search" value={query} maxLength={100} placeholder="Введите не менее двух букв ФИО" onChange={({ target }) => {
          setQuery(target.value);
          setSelected("");
        }} />
      </label>
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        Сотрудник *
        <select {...errorProps("applicantUuid")} name="applicantUuid" className={selectClass} value={selected} onChange={({ target }) => setSelected(target.value)} required>
          <option value="">Выберите сотрудника</option>
          {selected && !results?.applicants.some(({ uuid }) => uuid === selected) && <option value={selected}>{selected}</option>}
          {results?.applicants.map(({ uuid, fullName }) => <option key={uuid} value={uuid}>{fullName || uuid} · {uuid}</option>)}
        </select>
        {errorMessage("applicantUuid")}
      </label>
      {searchable && !results && !error && <p role="status" className="text-sm text-muted-foreground">Ищем сотрудников…</p>}
      {results && !results.applicants.length && <p role="status" className="text-sm text-muted-foreground">Сотрудники не найдены.</p>}
      {results?.hasMore && <p className="text-sm text-muted-foreground">Показаны первые 30 сотрудников. Уточните ФИО.</p>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">Не удалось загрузить сотрудников.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => {
            setResult(undefined);
            setAttempt((value) => value + 1);
          }}>Повторить</Button>
        </div>
      )}
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        Канал приёма *
        <Input {...errorProps("intakeChannel")} name="intakeChannel" defaultValue={initialChannel} required maxLength={64} placeholder="Например, телефон или личный приём" />
        {errorMessage("intakeChannel")}
      </label>
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        Дата и время приёма *
        <Input {...errorProps("intakeReceivedAt")} name="intakeReceivedAt" type="datetime-local" defaultValue={localDateTime(initialReceivedAt ? timestampDate(initialReceivedAt) : new Date())} required />
        {errorMessage("intakeReceivedAt")}
      </label>
    </div>
  );
}

function localDateTime(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
