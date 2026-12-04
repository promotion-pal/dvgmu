import { cn } from "@/shared/lib/utils";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { useMemo } from "react";
import type { FieldValues, Path } from "react-hook-form";
import { useDateParts } from "../date/use-date-parts";

interface PromBirthdayFieldProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  description?: string;
  required?: boolean;
}
export const PromBirthdayField = <T extends FieldValues>({
  name,
  label = "",
  description = "Выберите день, месяц и год вашего рождения",
  required = true,
}: PromBirthdayFieldProps<T>) => {
  const { parts, select, error } = useDateParts<T>(name);

  const days = useMemo(
    () => Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")),
    [],
  );
  const months = useMemo(
    () => Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")),
    [],
  );
  const years = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return Array.from({ length: currentYear - 1940 + 1 }, (_, i) =>
      String(currentYear - i),
    );
  }, []);

  return (
    <Field>
      {label && (
        <FieldLabel>
          {label}
          {required && <span className="text-red-500 ml-1">*</span>}
        </FieldLabel>
      )}

      <div className="flex gap-5 justify-center mt-1">
        <div>
          <Select
            value={parts.day}
            onValueChange={value => select("day", value)}
          >
            <SelectTrigger
              className={cn(error && "border-red-500 focus:ring-red-500")}
            >
              <SelectValue placeholder="День" />
            </SelectTrigger>

            <SelectContent>
              <SelectGroup>
                {days.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div>
          <Select
            value={parts.month}
            onValueChange={value => select("month", value)}
          >
            <SelectTrigger
              className={cn(error && "border-red-500 focus:ring-red-500")}
            >
              <SelectValue placeholder="Месяц" />
            </SelectTrigger>

            <SelectContent>
              <SelectGroup>
                {months.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div>
          <Select
            value={parts.year}
            onValueChange={value => select("year", value)}
          >
            <SelectTrigger
              className={cn(error && "border-red-500 focus:ring-red-500")}
            >
              <SelectValue placeholder="Год" />
            </SelectTrigger>

            <SelectContent>
              <SelectGroup>
                {years.map((y) => (
                  <SelectItem key={y} value={y}>
                    {y}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      {description && !error && (
        <FieldDescription>{description}</FieldDescription>
      )}

      {error && (
        <span className="text-red-500 text-sm mt-3 block text-center">
          {error}
        </span>
      )}
    </Field>
  );
};
