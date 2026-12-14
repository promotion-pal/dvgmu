import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";
import { SchedulaService } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { EventStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";

type FeedEvent = { id: string; name: string; location?: string; start: string; end: string; cancelled?: boolean };

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const text = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[,;]/g, "\\$&");

// RFC 5545 counts octets, including the continuation space.
function fold(line: string) {
    let result = "", length = 0;
    for (const character of line) {
        const size = Buffer.byteLength(character);
        if (length + size > 75) {
            result += "\r\n ";
            length = 1;
        }
        result += character;
        length += size;
    }
    return result;
}

function renderFeed(name: string, events: FeedEvent[], modified: Date) {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FESMU//Schedule//RU", "CALSCALE:GREGORIAN", "X-WR-CALNAME:" + text(name)];
    for (const event of events) {
        const uid = createHash("sha256").update(event.id).digest("hex") + "@schedule.fesmu.ru";
        lines.push("BEGIN:VEVENT", "UID:" + uid, "DTSTAMP:" + stamp(modified), "DTSTART:" + event.start,
            "DTEND:" + event.end, "SUMMARY:" + text(event.name));
        if (event.location) lines.push("LOCATION:" + text(event.location));
        if (event.cancelled) lines.push("STATUS:CANCELLED");
        lines.push("END:VEVENT");
    }
    return [...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}

const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Vladivostok" });

export async function serveCalendar(req: IncomingMessage, res: ServerResponse, api: string) {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.setHeader("Allow", "GET, HEAD");
        res.writeHead(405).end();
        return;
    }
    const url = new URL(req.url!, "http://localhost");
    const scope = /^\/calendar(?:\/group\/([^/]+))?\/schedule\.ics$/.exec(url.pathname);
    if (!scope || url.searchParams.has("timetable")) { res.writeHead(404).end(); return; }
    let group: string | null;
    try {
        group = scope[1] ? decodeURIComponent(scope[1]) : url.searchParams.get("group");
    } catch {
        res.writeHead(400).end();
        return;
    }
    if (!group?.trim()) { res.writeHead(400).end(); return; }
    const transport = createConnectTransport({ baseUrl: api, defaultTimeoutMs: 15000 });
    try {
        const now = new Date();
        const dateAt = (days: number) => localDate.format(now.getTime() + days * 86_400_000);
        const { events: published } = await createClient(SchedulaService, transport).publicScheduleFetch({
            omitFilterOptions: true,
            filter: { group, dateFrom: dateAt(-30), dateTo: dateAt(335) },
        });
        const events = published.map(event => {
            const midnight = Date.parse(event.date + "T00:00:00+10:00");
            const start = midnight + event.startMinute * 60000;
            return { id: "schedula:" + event.id, name: event.subject?.name || "Занятие", start: stamp(new Date(start)),
                end: stamp(new Date(start + event.durationMinutes * 60000)),
                location: event.roomLabel || [event.site, event.room, event.address].filter(Boolean).join(", "),
                cancelled: event.status === EventStatus.CANCELLED };
        });
        const body = req.method === "HEAD" ? undefined : renderFeed("Расписание ДВГМУ · " + group, events, now);
        res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=60", "X-Calendar-Events": String(events.length) });
        res.end(body);
    } catch (error) {
        const code = ConnectError.from(error).code;
        res.writeHead(code === Code.NotFound ? 404 : code === Code.InvalidArgument ? 400 : 502).end();
    }
}
