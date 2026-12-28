import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Mail, MessageCircle } from "lucide-react";
import { ENV } from "@/shared/config/env";
import { useUserProvider } from "@/widgets/session";
import { Button } from "@/shared/ui/button";

const categories = {
  tasks: "Заявки", certificates: "Справки", schedula: "Расписание",
  halls: "Бронирования", salaria: "Расчётные листки",
};
const channels = ["email", "max"] as const;
type Channel = typeof channels[number];
type Settings = Record<string, string | boolean | number> & { link?: string; maxVersion?: string; maxExpiresIn?: number };
type Params = { action: string; channel?: Channel; source?: string; enabled?: boolean; address?: string; code?: string; version?: string };
export type MaxLink = { url: string; version: string; expiresAt: number };

async function request(params: Params, refreshSession: () => Promise<void>): Promise<Settings> {
  const post = () => fetch(ENV.NOTIFICATIONS.replace(/\/$/, "") + "/contract.notification.service.InboxService/ChannelSettings", {
    method: "POST", credentials: "include", body: JSON.stringify(params),
    headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1" },
  });
  let response = await post();
  if (response.status === 401) {
    await refreshSession();
    response = await post();
  }
  if (!response.ok) {
      const { code, message } = await response.json().catch(() => ({}));
    if (code === "failed_precondition" && typeof message === "string") throw new Error(message);
    if (code === "resource_exhausted") throw new Error("Повторите запрос через минуту.");
    if (code === "already_exists") throw new Error("Этот аккаунт уже подключён.");
    if (code === "invalid_argument") throw new Error(params.action === "confirm"
      ? "Код неверный или устарел. После пяти попыток потребуется новый код."
      : "Проверьте адрес и доступность канала.");
    if (response.status === 401) throw new Error("Сессия истекла. Войдите в личный кабинет заново.");
    const reason = typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? " · " + code : "";
    throw new Error(`Не удалось выполнить запрос (HTTP ${response.status}${reason}).`);
  }
  return response.json();
}

export function ChannelSettings({ link, setLink }: {
  link?: MaxLink;
  setLink: Dispatch<SetStateAction<MaxLink | undefined>>;
}) {
  const refreshSession = useUserProvider((state) => state.refreshSession);
  const [data, setData] = useState<Settings>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState("");

  const apply = useCallback(({ link: url, ...settings }: Settings) => {
    setData(settings);
    setElapsed(0);
    if (url && settings.maxPending && settings.maxVersion && settings.maxExpiresIn) {
      setLink({ url, version: settings.maxVersion, expiresAt: Date.now() + settings.maxExpiresIn * 1000 });
    } else {
      setLink(previous => settings.maxPending && settings.maxVersion === previous?.version ? previous : undefined);
    }
  }, [setLink]);

  useEffect(() => {
    let active = true;
    request({ action: "get" }, refreshSession).then(result => { if (active) apply(result); })
      .catch(() => { if (active) setError("Не удалось загрузить настройки."); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [apply, refreshSession]);

  useEffect(() => {
    if (!data) return;
    const lifetime = Math.max(...channels.map(ch => Number(data[ch + "ExpiresIn"] || data[ch + "RetryIn"] || 0)));
    if (!lifetime) return;
    const start = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000);
      setElapsed(seconds);
      if (seconds >= lifetime) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [data]);

  async function update(params: Params) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request(params, refreshSession);
      apply(result);
      if (result.stale) setNotice("Настройки изменились в другой вкладке. Данные обновлены.");
      else if (params.action === "confirm") setNotice("Канал подключён. Выберите категории ниже.");
      else if (params.action === "toggle") setNotice("Настройки сохранены.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка соединения");
    } finally { setBusy(false); }
  }

  return <div className="grid gap-5">
    <div>
      <h2 className="text-lg font-semibold">Каналы доставки</h2>
      <p className="text-sm text-muted-foreground">В личном кабинете уведомления доступны всегда. Дополнительные каналы можно отключить в любой момент.</p>
    </div>
    {!data && (busy ? <p>Загружаем настройки…</p> : <Button onClick={() => update({ action: "get" })}>Повторить</Button>)}
    {data && channels.map(channel => {
      const email = channel === "email";
      const enabled = data[channel + "Enabled"];
      const linked = data[channel];
      const pending = data[channel + "Pending"] && Number(data[channel + "ExpiresIn"]) > elapsed;
      const version = String(data[channel + "Version"] ?? "");
      const retryIn = Math.max(0, Number(data[channel + "RetryIn"] ?? 0) - elapsed);
      const paused = !email && data.maxPaused;
      const label = email ? "Электронная почта" : "MAX";
      return <fieldset key={channel} disabled={busy} className="grid min-w-0 gap-3 border-t pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {email ? <Mail size={18}/> : <MessageCircle size={18}/>}
          <strong>{label}</strong>
          {linked && <span className="break-all text-sm">{email ? linked : paused ? "Приостановлен" : "Подключён"}</span>}
          {(linked || pending) && <Button className="ml-auto" variant="outline" type="button"
            onClick={() => update({ action: linked ? "disconnect" : "cancel", channel, version })}>{linked ? "Отключить" : "Отменить"}</Button>}
        </div>
        {linked && paused && <p className="text-sm">Чтобы возобновить доставку, откройте чат в MAX и снова запустите бота. Выбранные категории сохранены.</p>}
        {!enabled && (!linked || email || !data.maxConfigured) && <span className="text-sm text-muted-foreground">
          {!email && data.maxConfigured ? "Подключение MAX временно недоступно. Попробуйте позже." : "Канал пока недоступен"}
        </span>}
        {enabled && !linked && <>
          <form className="flex flex-wrap gap-2" onSubmit={event => {
            event.preventDefault();
            update({ action: "start", channel, address: String(new FormData(event.currentTarget).get("address") ?? "") });
          }}>
            {email && <input className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2" required name="address" type="email" placeholder="Адрес почты" aria-label="Адрес почты"/>}
            <Button type="submit" disabled={retryIn > 0} variant={pending ? "outline" : "default"}>{email ? "Получить код" : pending ? "Новая ссылка" : "Подключить MAX"}</Button>
          </form>
          {retryIn > 0 && <p className="text-sm text-muted-foreground">Повторный запрос через {retryIn} с.</p>}
          {!email && pending && (link?.version === version ? <div className="flex flex-wrap items-center gap-4">
            <QRCodeSVG value={link.url} size={144} marginSize={4}/>
            <div className="grid gap-1">
              <a className="font-medium underline" href={link.url} target="_blank" rel="noreferrer">Открыть бота в MAX</a>
              <p className="text-sm">Нажмите «Начать» и введите код из чата.</p>
            </div>
          </div> : <p className="text-sm">Если ещё не открывали бота, запросите новую ссылку.</p>)}
        </>}
        {pending && !linked && (enabled || (!email && data.maxConfigured)) && <form className="grid gap-2" onSubmit={event => {
          event.preventDefault();
          update({ action: "confirm", channel, code: String(new FormData(event.currentTarget).get("code")) });
        }}>
          <p className="text-sm">Введите код из {email ? "письма" : "MAX"} в течение 10 минут после запроса.</p>
          <div className="flex flex-wrap gap-2">
            <input aria-label={"Код · " + label} className="w-32 rounded-md border bg-background px-3 py-2" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required placeholder="6 цифр"/>
            <Button type="submit">Подтвердить</Button>
          </div>
        </form>}
      </fieldset>;
    })}
    {data && (data.email || data.max) && <table className="w-full text-sm">
      <thead><tr><th className="py-3 text-left">Категория</th><th>Почта</th><th>MAX</th></tr></thead>
      <tbody>{Object.entries(categories).map(([source, label]) => <tr key={source} className="border-t">
        <td className="py-3">{label}</td>
        {channels.map(channel => <td className="text-center" key={channel}>
          <input type="checkbox" className="size-5" aria-label={label + (channel === "email" ? " · Почта" : " · MAX")}
            disabled={busy || !data[channel]} checked={!!data[channel + "_" + source]}
            onChange={event => update({ action: "toggle", channel, source, enabled: event.target.checked })}/>
        </td>)}
      </tr>)}</tbody>
    </table>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </div>;
}
