'use client'

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Calendar, Clock3, MapPin, Menu, Phone, Stethoscope, X } from "lucide-react";
import { appConfig, primaryNav } from "@/shared/config/app";
import { cn } from "@/shared/lib/utils";

const tel = (v: string) => `tel:${v.replace(/[^\d+]/g, "")}`;

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);

  // Close the mobile menu on navigation — state adjustment during render.
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <header className="sticky top-0 z-50 border-b border-border/80 bg-background/90 shadow-sm shadow-foreground/5 backdrop-blur-xl">
      <div className="hidden border-b border-border/70 bg-foreground text-background sm:block">
        <div className="container mx-auto flex items-center justify-between gap-4 px-4 py-2 text-xs text-background/75">
          <span className="inline-flex items-center gap-2"><MapPin className="h-3.5 w-3.5 text-secondary" />{appConfig.address.short}, {appConfig.address.city}</span>
          <span className="inline-flex items-center gap-2"><Clock3 className="h-3.5 w-3.5 text-secondary" />Пн–Пт 08:00–20:00 · Сб 09:00–14:00</span>
        </div>
      </div>
      <div className="container mx-auto flex items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <Link href="/" className="group flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md shadow-primary/20 transition-transform group-hover:rotate-[-4deg]">
            <Stethoscope className="h-6 w-6" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold tracking-tight sm:text-base">{appConfig.name}</span>
            <span className="hidden text-[11px] text-muted-foreground sm:block">Поликлиника ДВГМУ · Хабаровск</span>
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <a
            href={tel(appConfig.phones[0].number)}
            className="hidden items-center gap-2 rounded-full px-2 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted sm:flex"
          >
            <Phone className="h-4 w-4 text-primary" />
            {appConfig.phones[0].number}
          </a>
          <Link
            href="/appointment"
            className="hidden items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/15 transition-all hover:-translate-y-0.5 hover:bg-primary/90 hover:shadow-lg sm:flex"
          >
            <Calendar className="h-4 w-4" />
            Записаться
          </Link>
          <button
            type="button"
            aria-label="Меню"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card transition-colors hover:bg-muted lg:hidden"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      <nav className="hidden border-t border-border/70 bg-white/75 lg:block">
        <div className="container mx-auto flex items-center justify-center gap-1 px-4 py-2 sm:px-6">
          {primaryNav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "whitespace-nowrap rounded-full px-3 py-2 text-sm transition-colors hover:bg-secondary hover:text-primary xl:px-4",
                isActive(item.href)
                  ? "bg-secondary font-semibold text-primary"
                  : "text-foreground/75",
              )}
            >
              {item.title}
            </Link>
          ))}
        </div>
      </nav>

      {open && (
        <nav className="border-t border-border bg-background/95 lg:hidden">
          <div className="container mx-auto flex flex-col px-4 py-3">
            {primaryNav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "rounded-xl border-b border-border/60 px-3 py-3 text-sm last:border-0",
                  isActive(item.href)
                    ? "bg-secondary font-semibold text-primary"
                    : "text-muted-foreground",
                )}
              >
                {item.title}
              </Link>
            ))}
            <Link
              href="/appointment"
              className="mt-3 mb-2 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/15"
            >
              <Calendar className="h-4 w-4" />
              Записаться на приём
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
