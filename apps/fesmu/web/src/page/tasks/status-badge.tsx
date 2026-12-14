import { Badge } from "@/shared/ui/badge";

function readableTextColor(background: string) {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(background.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000" : "#FFF";
}

export function StatusBadge({ name, color }: { name: string; color?: string }) {
  const style = color && /^#[0-9a-f]{6}$/i.test(color)
    ? { backgroundColor: color, color: readableTextColor(color) }
    : undefined;

  return (
    <Badge variant="secondary" className="h-auto max-w-full whitespace-normal wrap-anywhere" style={style}>
      {name}
    </Badge>
  );
}
