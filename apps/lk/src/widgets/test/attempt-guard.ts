export function installAttemptGuard(onScreenshot: () => void) {
  const block = (event: Event) => event.preventDefault();
  const blocked = ["copy", "cut", "contextmenu", "dragstart", "selectstart"];
  const apple = /Mac|iPhone|iPad/.test(window.navigator.platform);
  const onKey = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    const printScreen = event.key === "PrintScreen" || event.code === "PrintScreen";
    if (!printScreen && event.type === "keyup") return;
    const capture = event.metaKey && event.shiftKey && (apple
      ? ["Digit3", "Digit4", "Digit5"].includes(event.code) || ["3", "4", "5"].includes(key)
      : event.code === "KeyS" || key === "s");
    if (printScreen || capture) {
      event.preventDefault();
      onScreenshot();
    } else if ((event.ctrlKey || event.metaKey) &&
      (/^Key[CXAPS]$/.test(event.code) || ["c", "x", "a", "p", "s"].includes(key))) {
      event.preventDefault();
    }
  };
  for (const name of blocked) document.addEventListener(name, block, { capture: true });
  window.addEventListener("keydown", onKey, { capture: true });
  window.addEventListener("keyup", onKey, { capture: true });
  return () => {
    for (const name of blocked) document.removeEventListener(name, block, { capture: true });
    window.removeEventListener("keydown", onKey, { capture: true });
    window.removeEventListener("keyup", onKey, { capture: true });
  };
}

export function watchAttemptFocus(onChange: (away: boolean) => void) {
  const away = () => onChange(true);
  const check = () => onChange(document.hidden || !document.hasFocus());
  document.addEventListener("visibilitychange", check);
  window.addEventListener("blur", away);
  window.addEventListener("focus", check);
  check();
  return () => {
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("blur", away);
    window.removeEventListener("focus", check);
  };
}
