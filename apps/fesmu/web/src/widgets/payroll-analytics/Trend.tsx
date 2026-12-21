import { useState } from "react";
import { Table2, TrendingDown, TrendingUp } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer } from "@/shared/ui/chart";
import { Button } from "@/shared/ui/button";
import { money, period } from "@/features/salaria/format";
import c from "./analytics.module.css";

const short = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const percent = new Intl.NumberFormat("ru", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
export type TrendPoint = { add: number | bigint | null; partial: { add: boolean }; awaitingSlips?: boolean };

export function MonthlyTable({ series, year = 2026 }: { series: TrendPoint[]; year?: number }) {
  return (
    <table className={c.table}>
      <thead>
        <tr>
          <th scope="col">Месяц</th>
          <th scope="col">Начислено</th>
        </tr>
      </thead>
      <tbody>
        {series.map((s, i) => (
          <tr key={i}>
            <td>
              {period(i + 1, false, year)}
              {s.partial.add && <span className={c.chip}>Неполные данные</span>}
            </td>
            <td>{s.awaitingSlips ? "Ожидаются листки" : money(s.add)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Trend({
  series,
  month,
  annualAmount = null,
  year = 2026,
  select,
  table,
}: {
  series: TrendPoint[];
  month?: number;
  annualAmount?: bigint | number | null;
  year?: number;
  select: (n: number) => void;
  table: () => void;
}) {
  const [hover, set] = useState<number>();
  const n = series.length;
  const annual = month === undefined;
  const current = hover ?? month;
  const s = current === undefined ? undefined : series[current - 1];
  const prev = current === undefined ? undefined : series[current - 2];
  const delta =
    s && s.add !== null && !s.partial.add && prev?.add && !prev.partial.add
      ? ((Number(s.add) - Number(prev.add)) / Number(prev.add)) * 100
      : null;
  const points = series.map((v, i) => ({ month: i + 1, amount: v.add === null ? null : Number(v.add) / 100 }));
  const max = Math.max(0, ...points.map((p) => p.amount ?? 0));
  const scale = max >= 1e6 ? 1e6 : max >= 1e4 ? 1000 : 1;
  const min = Math.min(...points.map((p) => p.amount ?? max));
  const low = min === max ? 0 : min;
  const target = (max - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(target));
  const step = ([1, 2, 2.5, 5, 10].find((k) => k * power >= target) ?? 10) * power;
  const bottom = Math.floor(low / step);
  const top = Math.ceil((max || 1) / step);
  const ticks = Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step);
  const domain = [bottom * step, top * step];
  return (
    <section className={c.panel}>
      <div className={c.head}>
        <h2>Динамика начислений</h2>
        <Button size="icon" variant="ghost" onClick={table} aria-label="Все суммы по месяцам">
          <Table2 />
        </Button>
      </div>
      <p className={c.note}>{n === 1 ? period(n, false, year) : "Январь – " + period(n, false, year).toLowerCase()}</p>
      <div className={c.readout} aria-live="polite">
        <span className={c.note}>{current === undefined ? "За месяцы с начислениями" : period(current, false, year)}</span>
        <div>
          <strong className={c.add}>{money(s ? s.add : annualAmount)}</strong>
          {s?.partial.add ? (
            <span className={c.chip}>Неполные данные</span>
          ) : (
            delta !== null && (
              <span className={c.change}>
                {delta < 0 ? <TrendingDown /> : <TrendingUp />}
                {percent.format(delta)}% за месяц
              </span>
            )
          )}
        </div>
      </div>
      <span className={c.note}>{scale === 1e6 ? "млн ₽" : scale === 1000 ? "тыс. ₽" : "₽"}</span>
      <div className={c.plot}>
        <ChartContainer
          config={{ amount: { label: "Начислено", color: "var(--accent-money)" } }}
          className={c.chart}
          aria-hidden
        >
          <AreaChart
            accessibilityLayer={false}
            data={points}
            margin={{ top: 12, bottom: 9, left: 0, right: 0 }}
          >
            <defs>
              <linearGradient id="payroll-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-amount)" stopOpacity={0.22} />
                <stop offset="100%" stopColor="var(--color-amount)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--divider)" strokeDasharray="3 4" />
            <XAxis dataKey="month" type="number" domain={[0.5, n + 0.5]} hide />
            <YAxis
              width={44}
              ticks={ticks}
              domain={domain}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => (v / scale).toLocaleString("ru", { maximumFractionDigits: 2 })}
            />
            {!annual && <ReferenceLine x={current} stroke="var(--color-amount)" strokeDasharray="3 3" />}
            <Area
              type="monotone"
              dataKey="amount"
              stroke="var(--color-amount)"
              strokeWidth={2.5}
              fill="url(#payroll-fill)"
              fillOpacity={1}
              connectNulls={false}
              isAnimationActive={false}
              activeDot={false}
              dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => {
                if (index === undefined || series[index]?.add == null) return <g key={index} />;
                const color = series[index].partial.add ? "var(--withheld)" : "var(--color-amount)";
                const selected = annual || index + 1 === current;
                return (
                  <circle
                    key={index}
                    cx={cx}
                    cy={cy}
                    r={annual ? 4.5 : selected ? 6 : 3.5}
                    stroke={selected ? "var(--card)" : color}
                    strokeWidth={2}
                    fill={
                      selected || index + 1 === month || series[index].partial.add ? color : "var(--card)"
                    }
                  />
                );
              }}
            />
          </AreaChart>
        </ChartContainer>
        <div
          className={c.points}
          data-annual={annual}
          role="group"
          aria-label="Начисления по месяцам"
          onPointerLeave={() => set(undefined)}
        >
          {series.map((v, i) => (
            <button
              key={i}
              aria-pressed={annual ? v.add !== null : month === i + 1}
              aria-label={period(i + 1, false, year) + ", " + money(v.add) + (v.partial.add ? ", неполные данные" : "")}
              data-current={annual ? v.add !== null : current === i + 1}
              data-skip={n > 6 && i + 1 !== current && (i % 2 === 1 || Math.abs(i + 1 - (current ?? 1)) < 2)}
              onPointerMove={() => set(i + 1)}
              onFocus={() => set(i + 1)}
              onBlur={() => set(undefined)}
              onClick={() => {
                set(undefined);
                select(i + 1);
              }}
            >
              <span>{short[i]}</span>
            </button>
          ))}
        </div>
      </div>
      {series.some((v) => v.add === null || v.partial.add) && (
        <p className={c.note}>Разрыв линии — нет данных. Оранжевая точка — неполные начисления.</p>
      )}
    </section>
  );
}
