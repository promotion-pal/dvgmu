import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  GraduationCap,
  HeartPulse,
  MapPin,
  Phone,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import { appConfig } from "@/shared/config/app";
import { Reveal, RevealGroup, RevealItem } from "@/shared/components/reveal";
import { Section, SectionTitle, LinkCard } from "@/shared/components/ui-bits";
import { services } from "@/shared/data/services";
import { newsSorted, formatDate } from "@/shared/data/news";

const facts = [
  {
    icon: GraduationCap,
    title: "Подразделение ДВГМУ",
    text: "Структурное подразделение Дальневосточного государственного медицинского университета Минздрава России.",
  },
  {
    icon: HeartPulse,
    title: "Принцип семейной медицины",
    text: "Консультативно-диагностическая помощь строится по принципу семейной медицины — наблюдение всей семьи.",
  },
  {
    icon: ShieldCheck,
    title: "Лицензия и законодательство РФ",
    text: `Медицинская деятельность ведётся на основании лицензии ${appConfig.license} в соответствии с законодательством РФ.`,
  },
];

export default function HomePage() {
  const mainPhone = appConfig.phones[0].number;

  return (
    <>
      <section className="relative overflow-hidden border-b border-primary/10 bg-linear-to-br from-primary/8 via-background to-secondary/45">
        <div className="pointer-events-none absolute -right-36 -top-40 h-[30rem] w-[30rem] rounded-full border border-primary/10" />
        <div className="pointer-events-none absolute -right-20 -top-24 h-[22rem] w-[22rem] rounded-full border border-primary/10" />
        <div className="container mx-auto grid items-center gap-12 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16 lg:py-24">
          <div className="relative z-10">
            <Reveal
              as="span"
              className="inline-flex items-center gap-2 rounded-full border border-primary/15 bg-card/80 px-3.5 py-2 text-xs font-semibold tracking-wide text-primary shadow-sm sm:text-sm"
            >
              <span className="h-2 w-2 rounded-full bg-primary" />
              КЛИНИЧЕСКАЯ БАЗА ДВГМУ · ХАБАРОВСК
            </Reveal>
            <Reveal
              as="h1"
              delay={0.05}
              className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.08] tracking-tight text-balance break-words hyphens-auto sm:text-5xl lg:text-[3.55rem]"
            >
              Здоровье семьи —<br className="hidden sm:block" /> под вниманием специалистов
            </Reveal>
            <Reveal
              as="p"
              delay={0.1}
              className="mt-6 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg"
            >
              {appConfig.tagline} Принимаем по ОМС, ДМС и на платной основе.
            </Reveal>
            <Reveal delay={0.15} className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/appointment"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:-translate-y-0.5 hover:bg-primary/90 hover:shadow-xl hover:shadow-primary/20"
              >
                <CalendarDays className="h-4 w-4" />
                Записаться на приём
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/services"
                className="inline-flex min-h-12 items-center justify-center rounded-full border border-primary/20 bg-card/70 px-6 font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-card"
              >
                Направления помощи
              </Link>
            </Reveal>
            <Reveal delay={0.2} className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-primary" />Открыты с 1996 года</span>
              <span className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-primary" />Приём взрослых и детей</span>
            </Reveal>
          </div>

          <Reveal delay={0.12} className="relative mx-auto w-full max-w-[31rem] lg:mr-0">
            <div className="absolute -inset-4 rounded-[2rem] bg-primary/8 blur-2xl" />
            <div className="relative overflow-hidden rounded-[1.75rem] border border-white/50 bg-foreground p-6 text-background shadow-2xl shadow-foreground/15 sm:p-8">
              <div className="absolute -right-14 -top-16 h-56 w-56 rounded-full border border-background/10" />
              <div className="absolute -right-2 -top-4 h-32 w-32 rounded-full border border-background/10" />
              <div className="relative flex items-start justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-[0.18em] text-background/55">Клиника семейной медицины</span>
                  <h2 className="mt-3 max-w-xs text-2xl font-semibold leading-tight sm:text-3xl">Помощь рядом — на каждом этапе</h2>
                </div>
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-background/10 text-secondary">
                  <Stethoscope className="h-6 w-6" />
                </span>
              </div>
              <div className="relative mt-8 space-y-3">
                {[
                  { icon: HeartPulse, title: "Врачи разных специальностей", text: "Консультации и диагностика в одном месте" },
                  { icon: ShieldCheck, title: "ОМС, ДМС и платный приём", text: "Выберите удобный формат обращения" },
                  { icon: GraduationCap, title: "Клиническая база ДВГМУ", text: "Опыт университета и внимательный подход" },
                ].map(({ icon: Icon, title, text }) => (
                  <div key={title} className="flex items-center gap-4 rounded-2xl border border-background/10 bg-background/6 p-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-secondary/15 text-secondary"><Icon className="h-5 w-5" /></span>
                    <span><span className="block text-sm font-semibold">{title}</span><span className="mt-1 block text-xs leading-5 text-background/60">{text}</span></span>
                  </div>
                ))}
              </div>
              <a href={`tel:${mainPhone.replace(/[^\d+]/g, "")}`} className="relative mt-6 flex items-center justify-between gap-4 rounded-2xl bg-secondary px-5 py-4 text-foreground transition-colors hover:bg-secondary/85">
                <span className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/70"><Phone className="h-4 w-4 text-primary" /></span><span><span className="block text-xs text-foreground/60">Регистратура</span><span className="mt-0.5 block font-semibold">{mainPhone}</span></span></span>
                <ArrowRight className="h-5 w-5" />
              </a>
            </div>
            <div className="absolute -bottom-5 -left-5 hidden items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-xl shadow-foreground/10 sm:flex">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-secondary text-primary"><Clock3 className="h-5 w-5" /></span>
              <span><span className="block text-xs text-muted-foreground">Пн–Пт</span><span className="block font-semibold">08:00–20:00</span></span>
            </div>
          </Reveal>
        </div>
        <div className="border-t border-primary/10 bg-card/45">
          <div className="container mx-auto grid grid-cols-1 gap-4 px-4 py-5 sm:grid-cols-3 sm:px-6 md:py-6">
            {[
              { icon: GraduationCap, title: "Структурное подразделение ДВГМУ", detail: "Минздрав России" },
              { icon: MapPin, title: appConfig.address.short, detail: appConfig.address.city },
              { icon: Clock3, title: "Пн–Пт 08:00–20:00", detail: "Суббота 09:00–14:00" },
            ].map(({ icon: Icon, title, detail }) => (
              <div key={title} className="flex items-center gap-3 sm:justify-center sm:border-r sm:border-border last:sm:border-0">
                <Icon className="h-5 w-5 shrink-0 text-primary" />
                <span><span className="block text-sm font-semibold">{title}</span><span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span></span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Section>
        <RevealGroup className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {facts.map((f) => (
            <RevealItem
              key={f.title}
              className="rounded-2xl border border-primary/10 bg-card/85 p-7 text-center shadow-lg shadow-primary/5"
            >
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary">
                <f.icon className="h-7 w-7 text-primary" />
              </span>
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{f.text}</p>
            </RevealItem>
          ))}
        </RevealGroup>
      </Section>

      <Section muted>
        <Reveal>
          <SectionTitle center>Направления помощи</SectionTitle>
        </Reveal>
        <RevealGroup className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {services.slice(0, 6).map((s) => (
            <RevealItem key={s.slug}>
              <Link
                href={`/services#${s.slug}`}
                className="group flex h-full flex-col rounded-2xl border border-border/80 bg-card/85 p-6 shadow-sm shadow-foreground/5 transition-all duration-200 hover:-translate-y-1 hover:border-primary/35 hover:bg-card hover:shadow-xl hover:shadow-primary/8"
              >
                <Activity className="h-9 w-9 text-primary" />
                <h3 className="mt-4 text-lg font-semibold">{s.name}</h3>
                <p className="mt-2 flex-1 text-sm text-muted-foreground">{s.short}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
                  Подробнее
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </span>
              </Link>
            </RevealItem>
          ))}
        </RevealGroup>
        <Reveal className="mt-8 text-center">
          <Link
            href="/services"
            className="inline-flex items-center gap-2 rounded-full border border-primary px-6 py-2.5 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            Все направления и прейскурант
          </Link>
        </Reveal>
      </Section>

      <Section>
        <div className="grid items-center gap-10 md:grid-cols-2">
          <Reveal>
            <SectionTitle>О клинике</SectionTitle>
            <p className="mt-4 text-muted-foreground">
              «Клиника семейной медицины» основана в {appConfig.founded.year} году
              ({appConfig.founded.order}) как консультативно-диагностическая
              поликлиника Дальневосточного государственного медицинского
              университета. Медицинская помощь оказывается по принципу семейной
              медицины на основании лицензии и в соответствии с законодательством
              РФ.
            </p>
            <p className="mt-4 text-muted-foreground">
              Главный врач — {appConfig.chief.name}.
            </p>
            <Link
              href="/about"
              className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-primary"
            >
              Сведения о медицинской организации
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Reveal>
          <Reveal
            delay={0.1}
            className="relative flex h-72 items-center justify-center overflow-hidden rounded-[1.75rem] border border-primary/10 bg-linear-to-br from-secondary via-secondary/65 to-primary/10 md:h-80"
          >
            <div className="p-6 text-center">
              <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-[1.75rem] bg-card/75 shadow-lg shadow-primary/10"><Stethoscope className="h-9 w-9 text-primary" /></span>
              <p className="mt-4 text-xl font-bold">{appConfig.name}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Клиника федерального подчинения · {appConfig.address.city}
              </p>
            </div>
          </Reveal>
        </div>
      </Section>

      <Section muted>
        <Reveal>
          <SectionTitle center>Новости клиники</SectionTitle>
        </Reveal>
        <RevealGroup className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {newsSorted.slice(0, 3).map((n) => (
            <RevealItem key={n.slug}>
              <Link
                href={`/news/${n.slug}`}
                className="flex h-full flex-col rounded-2xl border border-border/80 bg-card/85 p-6 shadow-sm shadow-foreground/5 transition-all hover:-translate-y-1 hover:border-primary/30 hover:bg-card hover:shadow-lg"
              >
                <span className="text-sm font-medium text-primary">
                  {formatDate(n.date)}
                </span>
                <h3 className="mt-2 font-semibold">{n.title}</h3>
                <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">
                  {n.summary}
                </p>
              </Link>
            </RevealItem>
          ))}
        </RevealGroup>
        <Reveal className="mt-8 text-center">
          <Link
            href="/news"
            className="inline-flex items-center gap-2 rounded-full border border-primary px-6 py-2.5 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            Все новости
          </Link>
        </Reveal>
      </Section>

      <Section>
        <RevealGroup className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              href: "/programs",
              title: "Комплексные программы",
              description:
                "Боль в спине, радиоволновая хирургия, диагностика зрения, экспресс-лаборатория «Цито».",
            },
            {
              href: "/patients",
              title: "Пациентам",
              description:
                "Права и обязанности, диспансеризация, страховые организации, что взять на приём.",
            },
            {
              href: "/patients/faq",
              title: "Вопрос-ответ",
              description: "Ответы на частые вопросы пациентов клиники.",
            },
            {
              href: "/doctors",
              title: "Врачи",
              description: "Медицинские работники поликлиники и их квалификация.",
            },
            {
              href: "/oversight",
              title: "Контролирующие органы",
              description:
                "Минздрав РФ и края, ТФОМС, Росздравнадзор, Роспотребнадзор.",
            },
            {
              href: "/contacts",
              title: "Контакты и схема проезда",
              description: `${appConfig.address.short}, ${appConfig.address.city}. Запись: ${mainPhone}.`,
            },
          ].map((c) => (
            <RevealItem key={c.href}>
              <LinkCard {...c} />
            </RevealItem>
          ))}
        </RevealGroup>
      </Section>
    </>
  );
}
