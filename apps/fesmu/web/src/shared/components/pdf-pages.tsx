import { useEffect, useRef, useState, type FC } from "react";
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

/** Одна страница: рисуется, только когда подходит к экрану. */
export const PdfPage: FC<{ doc: PDFDocumentProxy; n: number; width: number; ratio: number; zoom: number }> = ({ doc, n, width, ratio, zoom }) => {
    const box = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const [near, setNear] = useState(false);
    const cssWidth = width * zoom;

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "1200px 0px" });
        io.observe(el);
        return () => io.disconnect();
    }, []);

    useEffect(() => {
        if (!near || !canvas.current) return;
        let task: { cancel: () => void } | undefined;
        let alive = true;
        doc.getPage(n).then((page) => {
            if (!alive || !canvas.current) return;
            const base = page.getViewport({ scale: 1 });
            const dpr = window.devicePixelRatio || 1;
            const viewport = page.getViewport({ scale: (cssWidth / base.width) * dpr });
            const c = canvas.current;
            c.width = viewport.width;
            c.height = viewport.height;
            const t = page.render({ canvas: c, viewport });
            task = t;
            t.promise.catch(() => {});
        });
        return () => {
            alive = false;
            task?.cancel();
        };
    }, [near, doc, n, cssWidth]);

    return (
        <div ref={box} id={`pdf-page-${n}`} data-pdf-page={n} className="mx-auto mb-4 bg-white shadow-sm ring-1 ring-border" style={{ width: cssWidth, height: cssWidth * ratio }}>
            {near && <canvas ref={canvas} className="size-full" />}
        </div>
    );
};

export default function PdfPages({ content }: { content: Uint8Array }) {
    const area = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    const [pdf, setPdf] = useState<{ doc: PDFDocumentProxy; ratio: number }>();
    const [error, setError] = useState(false);

    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(area.current!);
        const task = getDocument({ data: content.slice() });
        let active = true;
        task.promise.then(async doc => {
            const page = await doc.getPage(1);
            const { width, height } = page.getViewport({ scale: 1 });
            if (active) setPdf({ doc, ratio: height / width });
        }).catch(() => { if (active) setError(true); });
        return () => {
            active = false;
            observer.disconnect();
            void task.destroy();
        };
    }, [content]);

    return (
        <div ref={area} className="h-[55dvh] min-w-0 overflow-auto rounded-md border bg-muted p-2">
            {error ? <p role="alert">Не удалось открыть просмотр. Скачайте и проверьте PDF.</p>
                : !pdf || !width ? "Открываем PDF…"
                : Array.from({ length: pdf.doc.numPages }, (_, i) =>
                    <PdfPage key={i} {...pdf} n={i + 1} width={width} zoom={1} />)}
        </div>
    );
}
