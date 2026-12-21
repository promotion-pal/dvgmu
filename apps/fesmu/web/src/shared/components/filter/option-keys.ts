import type { KeyboardEvent } from "react";

/** Arrow keys move between native buttons. Tab still leaves a nonmodal picker. */
export function handleOptionKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.defaultPrevented) return;
  const input = event.target instanceof HTMLInputElement;
  if (!["ArrowDown", "ArrowUp"].includes(event.key) && !(input && event.key === "Enter")) return;
  event.preventDefault();
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-option]:not(:disabled)"),
  );
  if (!options.length) return;
  if (event.key === "Enter") {
    options[0].click();
    return;
  }
  const index = options.indexOf(event.target as HTMLElement);
  const next = event.key === "ArrowDown" ? index + 1 : index <= 0 ? options.length - 1 : index - 1;
  options[next % options.length].focus();
}
