import { Button } from "@/shared/ui/button";
import c from "./month-grid.module.css";

export function MonthGrid<T extends string | number>({ options, selected, onSelect }: {
  options: { value: T; label: string }[];
  selected?: T;
  onSelect: (value: T) => void;
}) {
  const rows = Math.ceil(options.length / 2);
  return (
    <div className={c.months} style={{ gridTemplateRows: `repeat(${rows}, auto)` }}>
      {options.map(({ value, label }) => (
        <Button
          key={value}
          type="button"
          variant={value === selected ? "default" : "ghost"}
          className="min-w-0 px-1 text-sm"
          aria-pressed={value === selected}
          onClick={() => onSelect(value)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
