import { startTransition, useReducer, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

export function useTaskSearch() {
  const [params, setParams] = useSearchParams();
  const [revision, reset] = useReducer((value: number) => value + 1, 0);
  function resetSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="search"]').forEach((input) => {
      input.value = "";
    });
    startTransition(() => {
      reset();
      setParams({});
    });
  }
  const inputKey = (name: string) => [name, revision, params.get(name)].join("-");
  return { params, setParams, resetSearch, inputKey };
}
