import { Info } from "lucide-react";

interface CommonInfoProps {
  title: string;
  description: string;
}

export function CommonInfo({ title, description }: CommonInfoProps) {
  return (
    <span className="group relative inline-flex items-center" tabIndex={0} aria-label={`${title}: ${description}`}>
      <Info aria-hidden="true" className="size-4 text-slate-400" />
      <span className="pointer-events-none absolute bottom-full right-0 z-20 mb-2 hidden w-56 rounded-lg bg-slate-900 p-3 text-xs text-white shadow-lg group-hover:block group-focus:block">
        <span className="block font-semibold">{title}</span>
        <span className="mt-1 block text-slate-200">{description}</span>
      </span>
    </span>
  );
}
