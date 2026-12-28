import { useEffect, useState } from "react";
import { CalendarPlusIcon } from "lucide-react";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/widgets/schedula/shared/ui/dialog";
import { CommonShareLink } from "@/widgets/schedula/shared/components/share";

export function CalendarSubscription({ group }: { group: string }) {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState("");
    const path = "/calendar/group/" + encodeURIComponent(group) + "/schedule.ics";
    const url = new URL(path, import.meta.env.VITE_CALENDAR_PUBLIC_ORIGIN || window.location.origin);
    const href = url.href;
    const subscriptionHref = href.replace(/^https?:/, "webcal:");
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        fetch(path, { method: "HEAD", signal: controller.signal, cache: "no-cache" })
            .then(response => {
                const count = response.headers.get("X-Calendar-Events");
                if (!response.ok || count === null) throw new Error();
                setStatus("Занятий в подписке: " + count);
            }).catch(() => {
                if (!controller.signal.aborted) setStatus("Не удалось загрузить расписание для подписки.");
            });
        return () => controller.abort();
    }, [open, path]);
    return (
        <Dialog open={open} onOpenChange={value => { setStatus(""); setOpen(value); }}>
            <DialogTrigger asChild>
                <Button variant="outline"><CalendarPlusIcon />Подписаться на календарь</Button>
            </DialogTrigger>
            <DialogContent className="gap-3 p-4 sm:p-4">
                <DialogHeader className="gap-1 pr-8">
                    <DialogTitle>Подписка на расписание</DialogTitle>
                    <DialogDescription>Группа {group}</DialogDescription>
                </DialogHeader>
                <p role="status" className="text-sm">{status || "Проверяем расписание…"}</p>
                <Button asChild>
                    <a href={subscriptionHref}><CalendarPlusIcon />Подписаться</a>
                </Button>
                <p className="text-sm text-muted-foreground">Скопируйте ссылку и вставьте её в поле подписки в календаре.</p>
                <CommonShareLink className="min-h-11 gap-2 px-4 py-2" url={href} label="Скопировать ссылку" />
            </DialogContent>
        </Dialog>
    );
}
