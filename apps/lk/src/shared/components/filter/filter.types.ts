import type { PromSelectOption } from "@/features/lib/form/select";

export type FilterFieldType = "text" | "number" | "date" | "select" | "multi-select" | "boolean";
export type FilterConjunction = "and" | "or";
export type FilterOperator =
  | "equals" | "not-equals" | "contains" | "not-contains" | "starts-with" | "ends-with"
  | "greater-than" | "greater-or-equal" | "less-than" | "less-or-equal" | "between"
  | "in" | "not-in" | "is-true" | "is-false" | "is-empty" | "is-not-empty";

export interface FilterField<T = unknown> {
  /** Supports dotted paths, for example `student.group`. */
  name: string;
  label: string;
  type: FilterFieldType;
  options?: PromSelectOption[];
  placeholder?: string;
  getValue?: (item: T) => unknown;
}

export type FilterValue = string | string[];

export interface FilterCondition {
  kind: "condition";
  id: string;
  field: string;
  operator: FilterOperator;
  value?: FilterValue;
}

export interface FilterGroup {
  kind: "group";
  id: string;
  conjunction: FilterConjunction;
  children: FilterNode[];
}

export type FilterNode = FilterCondition | FilterGroup;

export interface FilterInputProps {
  field: FilterField;
  value?: FilterValue;
  onChange: (value: FilterValue | undefined) => void;
}
