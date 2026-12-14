import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import c from "./analytics.module.css";

export function Picker({
  label,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  placeholder?: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={c.select}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
        {Object.entries(options).map(([key, title]) => (
          <SelectItem key={key} value={key} className="whitespace-normal">
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
