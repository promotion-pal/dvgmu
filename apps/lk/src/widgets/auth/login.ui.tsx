import { useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff, GraduationCap, UserRound, BriefcaseBusiness } from "lucide-react";
import { useUserProvider } from "@/widgets/session";
import { completeStudentActivation, requestStudentActivation } from "./auth.api";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { LanguageControl, useAppLanguage } from "@/widgets/test/testing-i18n";
import "./login.ui.css";

type IdentityType = "employee" | "student";
type StudentMode = "activate" | "password";

export function LoginPage() {
  const { tr } = useAppLanguage();
  const activationToken = new URLSearchParams(window.location.search).get("activation") ?? "";
  const login = useUserProvider((state) => state.login);
  const refreshUser = useUserProvider((state) => state.me);
  const providerError = useUserProvider((state) => state.error);
  const [identityType, setIdentityType] = useState<IdentityType | null>(null);
  const [studentMode, setStudentMode] = useState<StudentMode>("activate");
  const [loginValue, setLoginValue] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [linkSent, setLinkSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const selectIdentity = (type: IdentityType) => {
    setIdentityType(type);
    setStudentMode("activate");
    setLoginValue("");
    setPassword("");
    setEmail("");
    setLinkSent(false);
    setPasswordConfirmation("");
    setShowPassword(false);
    setError("");
  };

  const backToIdentitySelection = () => {
    setIdentityType(null);
    setStudentMode("activate");
    setLoginValue("");
    setPassword("");
    setEmail("");
    setLinkSent(false);
    setPasswordConfirmation("");
    setShowPassword(false);
    setError("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (activationToken && password !== passwordConfirmation) {
      setError("Пароли не совпадают.");
      return;
    }
    if (activationToken && Array.from(password).length < 8) {
      setError("Пароль должен содержать не менее 8 символов.");
      return;
    }
    if (activationToken && new TextEncoder().encode(password).length > 72) {
      setError("Пароль слишком длинный. Сократите его и попробуйте снова.");
      return;
    }
    setLoading(true);
    try {
      if (activationToken) {
        await completeStudentActivation(activationToken, password, passwordConfirmation);
        await refreshUser();
      } else if (identityType === "student" && studentMode === "activate") {
        await requestStudentActivation(loginValue, email);
        setLinkSent(true);
      } else {
        await login(loginValue, password);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
    } finally {
      setLoading(false);
    }
  };

  const isEmployee = identityType === "employee";
  const isStudent = identityType === "student" || Boolean(activationToken);
  const isStudentActivation = isStudent && !activationToken && studentMode === "activate";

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
                {!identityType && !activationToken && <CardDescription>{tr("Выбери, как ты входишь в личный кабинет.")}</CardDescription>}
            </div>
          </CardHeader>
          <CardContent className="login-card-content">
            {!identityType && !activationToken ? (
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
            ) : linkSent ? (
              <div className="login-activation-message" role="status">
                <p>{tr("На вашу электронную почту отправлено письмо со ссылкой для входа.")}</p>
                <p>{tr("Ссылка действует 30 минут.")}</p>
              </div>
            ) : (
              <form className="login-form" onSubmit={submit}>
                {identityType === "student" && !linkSent && <div className="login-student-modes" role="group" aria-label={tr("Способ входа студента")}>
                  <button className={studentMode === "activate" ? "is-active" : ""} onClick={() => { setStudentMode("activate"); setError(""); }} type="button">{tr("Первый вход")}</button>
                  <button className={studentMode === "password" ? "is-active" : ""} onClick={() => { setStudentMode("password"); setError(""); }} type="button">{tr("Вход с паролем")}</button>
                </div>}
                {!activationToken && <label className="login-label text-sm font-medium">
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
                </label>}
                {isStudentActivation && <label className="login-label text-sm font-medium">
                  {tr("Личная почта")}
                  <input autoComplete="email" className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} placeholder="name@example.com" />
                </label>}
                {(!isStudent || studentMode === "password") && !activationToken && <label className="login-label text-sm font-medium">
                  {tr("Пароль")}
                  <span className="login-password-field">
                    <input autoComplete="current-password" className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600" onChange={(event) => setPassword(event.target.value)} placeholder={tr("Введите пароль")} required type={showPassword ? "text" : "password"} value={password} />
                    <button aria-label={showPassword ? tr("Скрыть пароль") : tr("Показать пароль")} aria-pressed={showPassword} className="login-password-toggle" onClick={() => setShowPassword((visible) => !visible)} type="button">{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button>
                  </span>
                </label>}
                {activationToken && <>
                  <p className="text-sm text-slate-600">{tr("Укажите пароль для входа в личный кабинет.")}</p>
                  <label className="login-label text-sm font-medium">{tr("Пароль")}
                    <input autoComplete="new-password" className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600" minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
                  </label>
                  <label className="login-label text-sm font-medium">{tr("Повторите пароль")}
                    <input autoComplete="new-password" className="login-input h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600" minLength={8} onChange={(event) => setPasswordConfirmation(event.target.value)} required type="password" value={passwordConfirmation} />
                  </label>
                </>}
                {(error || providerError?.message) && <p className="text-sm text-red-700" role="alert">{tr(error || providerError?.message || "Load failed")}</p>}
                <Button className="login-submit h-11 w-full rounded-lg bg-blue-700 px-4 text-base font-semibold text-white shadow-sm hover:bg-blue-800 disabled:bg-slate-400" disabled={loading} type="submit">
                  {loading ? tr("Подождите…") : activationToken ? tr("Установить пароль и войти") : isStudentActivation ? tr("Получить ссылку для первого входа") : tr("Войти")}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
