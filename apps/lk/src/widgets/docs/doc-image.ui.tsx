import { useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";

type DocImageProps = {
  alt: string;
  caption?: string;
} & ({ n: number; src?: never } | { src: string; n?: never });

export function DocImage({ n, src: imageSrc, alt, caption }: DocImageProps) {
  const [failed, setFailed] = useState(false);
  const src = imageSrc ?? `/docs/img/yandex-mail/${n}.png`;

  if (failed) return <p role="status">Изображение недоступно: {alt}</p>;

  return (
    <figure className="my-3">
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className="h-auto max-h-[34rem] w-full object-contain" />
          </button>
        </DialogTrigger>
        <DialogContent className="max-w-[95vw] p-2 sm:max-w-5xl">
          <DialogTitle className="sr-only">{alt}</DialogTitle>
          <img src={src} alt={alt} className="h-auto max-h-[80vh] w-full rounded object-contain" />
        </DialogContent>
      </Dialog>
      {caption && <figcaption className="mt-1.5 text-xs text-slate-500">{caption}</figcaption>}
    </figure>
  );
}
