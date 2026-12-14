export function validTaskText(text: string) {
  return text.length > 0 && Array.from(text).length <= 4000 && !text.includes("\0");
}
