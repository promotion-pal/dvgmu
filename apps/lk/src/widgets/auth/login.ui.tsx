import { useState, type FormEvent } from "react";
import { useUserProvider } from "@/widgets/session";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/shared/ui/card";
import { LanguageControl } from "@/widgets/test/testing-i18n";

export function LoginPage() {
  const login = useUserProvider((state) => state.login);
  const providerError = useUserProvider((state) => state.error);
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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

  return (
    <main className="grid min-h-screen place-items-center bg-slate-100 px-4 py-10">
      <div className="fixed right-4 top-4 z-10"><LanguageControl /></div>
      <Card className="w-full max-w-md" size="lg">
        <CardHeader>
          <h1 className="text-2xl font-semibold text-slate-900">Вход в личный кабинет</h1>
          <CardDescription>Войди с помощью email или номера зачетной книжки и пароля.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit}>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Email или номер зачетной книжки
              <input
                autoComplete="username"
                className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                onChange={(event) => setLoginValue(event.target.value)}
                required
                type="text"
                value={loginValue}
                placeholder="Email или номер зачетной книжки"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Пароль
              <input
                autoComplete="current-password"
                className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Введите пароль"
                required
                type="password"
                value={password}
              />
            </label>
            {(error || providerError?.message) && <p className="text-sm text-red-700" role="alert">{error || providerError?.message}</p>}
            <Button className="h-11 w-full rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:bg-slate-400" disabled={loading} type="submit">
              {loading ? "Вход…" : "Войти"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
