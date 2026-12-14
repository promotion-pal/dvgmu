import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Settings2 } from "lucide-react";
import {
  PayrollPermission,
  type PayrollGrant,
  type PayrollPermissionsResponse,
  type PayrollProfileAccess,
  type PayrollUnit,
} from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { payrollClient, payrollDenied, usePayrollRequest } from "@/features/salaria/payroll-api";
import { CommonControlState, CommonError, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { PayrollPage } from "./PayrollPage";
import { Picker } from "./Picker";
import c from "./analytics.module.css";

type Grant = Pick<PayrollGrant, "permission" | "unitId">;
type Feedback = { message: string; error?: boolean };

function sameGrant(a: Grant, b: Grant) {
  return a.permission === b.permission && a.unitId === b.unitId;
}

function PermissionForm({ profile, units, reload }: {
  profile: PayrollProfileAccess;
  units: PayrollUnit[];
  reload: (feedback: Feedback) => void;
}) {
  const [grants, setGrants] = useState<Grant[]>(profile.grants);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const access = usePayrollAccess();

  useEffect(() => () => pending.current?.abort(), []);

  const changed = grants.length !== profile.grants.length ||
    grants.some((grant) => !profile.grants.some((saved) => sameGrant(grant, saved)));

  const checkbox = (permission: PayrollPermission, unitId: string, label: string) => {
    const grant = { permission, unitId };
    return (
      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={grants.some((item) => sameGrant(item, grant))}
          onChange={(event) => {
            const checked = event.target.checked;
            setGrants((current) => checked ? [...current, grant] : current.filter((item) => !sameGrant(item, grant)));
          }}
        />
        {label}
      </label>
    );
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      await payrollClient.payrollPermissionsSet({
        profileId: profile.profileId,
        expectedRevision: profile.revision,
        grants,
      }, { signal: controller.signal });
      if (!controller.signal.aborted) reload({ message: "Права сохранены." });
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (ConnectError.from(failure).code === Code.Aborted) {
        reload({ message: "Права уже изменились. Загружены актуальные настройки. Проверьте их перед сохранением.", error: true });
      } else if (payrollDenied(failure)) {
        setError("Нет права на изменение доступа.");
        access?.refresh();
      } else {
        setError("Не удалось сохранить права. Можно повторить запрос.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  return (
    <form className="grid gap-5" onSubmit={save} aria-label={`Права пользователя ${profile.name}`}>
      <fieldset className="grid gap-3" disabled={busy}>
        <legend className="mb-2 font-semibold">Университет</legend>
        {checkbox(PayrollPermission.UNIVERSITY_SUMMARY, "", "Сводка университета")}
      </fieldset>
      <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
        {units.map((unit) => (
          <fieldset key={unit.id} className="rounded-lg border border-border px-3 pb-3" disabled={busy}>
            <legend className="mx-1 px-1 font-semibold">{unit.name}</legend>
            <div className="grid gap-3 pt-1.5">
              {checkbox(PayrollPermission.UNIT_SUMMARY, unit.id, "Сводка подразделения")}
              {checkbox(PayrollPermission.UNIT_DETAIL, unit.id, "Персональная детализация")}
            </div>
          </fieldset>
        ))}
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!changed || busy}>{busy ? "Сохраняем…" : "Сохранить права"}</Button>
        {changed && <Button type="button" variant="outline" disabled={busy} onClick={() => {
          setGrants(profile.grants);
          setError("");
        }}>Отменить изменения</Button>}
      </div>
    </form>
  );
}

export function PayrollPermissions() {
  const [selected, setSelected] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal: AbortSignal) =>
    payrollClient.payrollPermissionsFetch({}, { signal }), []);
  const refresh = (result?: Feedback) => {
    setFeedback(result);
    setRevision((value) => value + 1);
  };
  return (
    <PayrollPage title="Доступ к аналитике">
      <Dialog onOpenChange={(open) => {
        if (open) setFeedback(undefined);
      }}>
        <section className={c.panel}>
          <div className={c.toolbar}>
            <h2>Права на сводки и детализацию</h2>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm"><Settings2 />Настроить доступ</Button>
            </DialogTrigger>
          </div>
        </section>
        <DialogContent className={`${c.dialog} max-h-[85dvh] overflow-y-auto`}>
          <DialogTitle>Настройка доступа</DialogTitle>
          <DialogDescription>Выберите пользователя и отметьте доступные ему сводки и детализацию.</DialogDescription>
          {feedback && (
            <p role={feedback.error ? "alert" : "status"} className={feedback.error ? c.notice : c.note}>
              {feedback.message}
            </p>
          )}
          <PermissionsDirectory
            key={revision}
            load={load}
            selected={selected}
            choose={(profile) => {
              setFeedback(undefined);
              setSelected(profile);
            }}
            reload={refresh}
          />
        </DialogContent>
      </Dialog>
    </PayrollPage>
  );
}

function PermissionsDirectory({ load, selected, choose, reload }: {
  load: (signal: AbortSignal) => Promise<PayrollPermissionsResponse>;
  selected: string;
  choose: (profile: string) => void;
  reload: (feedback?: Feedback) => void;
}) {
  const state = usePayrollRequest(load);
  const data = state.status === "ready" ? state.data : undefined;
  const profile = data?.profiles.find((item) => item.profileId === selected);
  const denied = state.status === "denied";
  return (
    <CommonControlState
      isLoading={state.status === "loading"}
      isError={denied || state.status === "error" || state.status === "missing"}
      isEmpty={false}
      error={denied
        ? <CommonError title="Управление недоступно" description="Для изменения прав требуется отдельное полномочие Salaria." />
        : <CommonServiceError service="Salaria" onRetry={() => reload()} />}
    >
      {data && (
        <section className={c.form} aria-label="Назначение прав">
          <div>
            Пользователь
            <Picker label="Пользователь" placeholder="Выберите пользователя" value={profile?.profileId ?? ""}
              options={Object.fromEntries(data.profiles.map((item) => [item.profileId, item.name]))}
              onChange={choose} />
          </div>
          {profile && <PermissionForm key={profile.profileId} profile={profile} units={data.units} reload={reload} />}
        </section>
      )}
    </CommonControlState>
  );
}
