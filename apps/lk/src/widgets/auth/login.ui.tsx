import { useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff, GraduationCap, UserRound, BriefcaseBusiness } from "lucide-react";
import { useUserProvider } from "@/widgets/session";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { LanguageControl, useAppLanguage } from "@/widgets/test/testing-i18n";
import "./login.ui.css";

type IdentityType = "employee" | "student";

export function LoginPage() {
  const { tr } = useAppLanguage();
  const login = useUserProvider((state) => state.login);
  const providerError = useUserProvider((state) => state.error);
  const [identityType, setIdentityType] = useState<IdentityType | null>(null);
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const selectIdentity = (type: IdentityType) => {
    setIdentityType(type);
    setLoginValue("");
    setPassword("");
    setShowPassword(false);
    setError("");
  };

  const backToIdentitySelection = () => {
    setIdentityType(null);
    setLoginValue("");
    setPassword("");
    setShowPassword(false);
    setError("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(loginValue, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
    } finally {
      setLoading(false);
    }
  };

  const isEmployee = identityType === "employee";

  return (
    <main className="login-page">
      <div className="login-language"><LanguageControl /></div>
      <div className="login-panel">
        {identityType && (
          <button className="login-identity-back" onClick={backToIdentitySelection} type="button">
            <ArrowLeft aria-hidden="true" />
            <span>{tr("К выбору типа входа")}</span>
          </button>
        )}
        <Card className="login-card w-full" size="lg">
          <CardHeader className="login-card-header">
            <span className="login-brand-mark" aria-hidden="true">
              {identityType === "employee" ? <BriefcaseBusiness /> : identityType === "student" ? <UserRound /> : <GraduationCap />}
            </span>
            <div className="login-heading-copy">
              <h1 className="text-2xl font-semibold text-slate-900">{tr("Вход в личный кабинет")}</h1>
                {!identityType && <CardDescription>{tr("Выбери, как ты входишь в личный кабинет.")}</CardDescription>}
            </div>
          </CardHeader>
          <CardContent className="login-card-content">
            {!identityType ? (
              <div className="login-identity-options" aria-label={tr("Кто входит в личный кабинет")}>
                <button className="login-identity-option" onClick={() => selectIdentity("employee")} type="button">
                  <BriefcaseBusiness aria-hidden="true" />
                  <span><strong>{tr("Сотрудник")}</strong><small>{tr("Вход по рабочей почте")}</small></span>
                </button>
                <button className="login-identity-option" onClick={() => selectIdentity("student")} type="button">
                  <UserRound aria-hidden="true" />
                  <span><strong>{tr("Студент")}</strong><small>{tr("Вход по номеру зачётной книжки")}</small></span>
                </button>
              </div>
            ) : (
              <form className="login-form" onSubmit={submit}>
                <label className="login-label text-sm font-medium">
                  {isEmployee ? tr("Рабочая почта") : tr("Номер зачётной книжки")}
                  <input
                    autoComplete="username"
                    className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    onChange={(event) => setLoginValue(event.target.value)}
                    required
                    type={isEmployee ? "email" : "text"}
                    value={loginValue}
                    placeholder={isEmployee ? "name@fesmu.ru" : tr("Введите номер зачётной книжки")}
                  />
                </label>
                <label className="login-label text-sm font-medium">
                  {tr("Пароль")}
                  <span className="login-password-field">
                    <input
                      autoComplete="current-password"
                      className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={tr("Введите пароль")}
                      required
                      type={showPassword ? "text" : "password"}
                      value={password}
                    />
                    <button
                      aria-label={showPassword ? tr("Скрыть пароль") : tr("Показать пароль")}
                      aria-pressed={showPassword}
                      className="login-password-toggle"
                      onClick={() => setShowPassword((visible) => !visible)}
                      type="button"
                    >
                      {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                    </button>
                  </span>
                </label>
                {(error || providerError?.message) && <p className="text-sm text-red-700" role="alert">{tr(error || providerError?.message || "Load failed")}</p>}
                <Button className="login-submit h-11 w-full rounded-lg bg-blue-700 px-4 text-base font-semibold text-white shadow-sm hover:bg-blue-800 disabled:bg-slate-400" disabled={loading} type="submit">
                  {loading ? tr("Вход…") : tr("Войти")}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
