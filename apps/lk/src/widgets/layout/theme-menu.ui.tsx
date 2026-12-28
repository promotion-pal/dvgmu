import { Monitor, Moon, Sun } from "lucide-react";
import { ChoiceDropdown } from "@/shared/ui/choice-dropdown";
import { setThemePreference, useThemePreference, type ThemePreference } from "@/shared/lib/theme";

const options = [
  { value: "light", label: "Светлая", icon: <Sun className="size-4" /> },
  { value: "dark", label: "Тёмная", icon: <Moon className="size-4" /> },
  { value: "system", label: "Системная", icon: <Monitor className="size-4" /> },
] as const;

export function ThemeMenu() {
  const theme = useThemePreference();
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  return <ChoiceDropdown<ThemePreference> compact label="Тема оформления" value={theme} options={options} icon={<Icon className="size-4" />} onChange={setThemePreference} />;
}
