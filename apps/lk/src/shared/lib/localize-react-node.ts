import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { appText } from "@/widgets/test/testing-i18n";

const translatableAttributes = new Set(["alt", "aria-label", "description", "label", "placeholder", "title"]);

export function localizeReactNode(node: ReactNode): ReactNode {
  if (typeof node === "string") {
    const text = node.trim();
    if (!text) return node;
    const translated = appText(text);
    return translated === text ? node : node.replace(text, translated);
  }
  if (Array.isArray(node)) return node.map((child) => localizeReactNode(child));
  if (!isValidElement(node)) return node;

  const element = node as ReactElement<Record<string, unknown>>;
  const props: Record<string, unknown> = { ...element.props };
  if ("children" in props) props.children = localizeReactNode(props.children as ReactNode);
  for (const [key, value] of Object.entries(props)) {
    if (translatableAttributes.has(key) && typeof value === "string") props[key] = appText(value);
  }
  return cloneElement(element, props);
}
