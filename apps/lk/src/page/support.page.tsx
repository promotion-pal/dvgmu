import { ArrowRight, FileText, Headset, LifeBuoy } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { ROUTER } from "@/shared/config/path";

export function SupportPage() {
  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <header className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
              <Headset aria-hidden="true" className="size-6" />
            </span>
            <div>
              <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">IT-поддержка</h1>
              <p className="m-0 mt-1 text-sm text-slate-500 sm:text-base">Сервисы и справочная информация</p>
            </div>
          </div>
          <Button asChild variant="outline" className="shrink-0 rounded-lg">
            <Link to={ROUTER.INDEX}>В личный кабинет</Link>
          </Button>
        </header>

        <section aria-labelledby="support-sections-title">
          <h2 className="mb-4 text-lg font-semibold text-slate-900" id="support-sections-title">Разделы поддержки</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Link className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" to={ROUTER.DOCUMENTS}>
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                    <FileText aria-hidden="true" className="size-5" />
                  </span>
                  <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Справочник</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">Справочные материалы и документы</p>
              </Card>
            </Link>
            <a
              className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              href={ROUTER.HELP_DESK}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Card variant="interactive" className="h-full p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl bg-blue-50 text-blue-700">
                    <LifeBuoy aria-hidden="true" className="size-5" />
                  </span>
                  <ArrowRight aria-hidden="true" className="mt-1 size-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-slate-700" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">Оставить заявку</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">Создать обращение в IT-поддержку</p>
              </Card>
            </a>
          </div>
        </section>
      </div>
    </main>
  );
}
