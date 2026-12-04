import type { FieldValues, Path } from "react-hook-form";
import { get, useFormContext } from "react-hook-form";
import type z from "zod";

export interface PromFieldsConfig<S extends z.ZodSchema> {
  schema: S;
  defaultValues: z.infer<S>;
}

interface UseFormFieldProps<T extends FieldValues> {
  name: Path<T>;
}

export const useFormField = <T extends FieldValues>({
  name,
}: UseFormFieldProps<T>) => {
  const {
    register,
    formState: { errors },
  } = useFormContext<T>();

  // get() so nested names (field arrays, e.g. "questions.0.text") find their error too.
  const error = get(errors, name)?.message as string;
  return {
    name,
    register: register(name),
    error,
  };
};
