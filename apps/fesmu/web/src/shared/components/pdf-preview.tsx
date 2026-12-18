import { DownloadIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef } from "react";
import { Button } from "@/shared/ui/button";

const PdfPages = lazy(() => import("./pdf-pages"));

export function PdfPreview({ content, title, downloadOnly = false }: {
  content: Uint8Array;
  title: string;
  downloadOnly?: boolean;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: "application/pdf" }));
    if (link.current) link.current.href = url;
    return () => URL.revokeObjectURL(url);
  }, [content]);

  return (
    <>
      {!downloadOnly && <Suspense fallback="Открываем PDF…"><PdfPages content={content} /></Suspense>}
      <Button asChild variant="outline" className="w-fit">
        <a ref={link} download={/\.pdf$/i.test(title) ? title : title + ".pdf"}>
          <DownloadIcon />Скачать PDF
        </a>
      </Button>
    </>
  );
}
