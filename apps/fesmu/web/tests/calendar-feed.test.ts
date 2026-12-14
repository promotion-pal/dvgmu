import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("calendar subscription preserves identity, scopes groups and reflects moves and cancellations", async (t) => {
    const vite = await createServer({
        root: fileURLToPath(new URL("../", import.meta.url)),
        cacheDir: "node_modules/.vite-calendar-feed-test",
        server: { middlewareMode: true, ws: false },
        optimizeDeps: { noDiscovery: true },
    });
    try {
        const { serveCalendar } = await vite.ssrLoadModule("/server/calendar-feed.ts");
        let upstream: object = {};
        const requests: string[] = [];
        t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
            requests.push(url + ":" + new TextDecoder().decode(options.body as Uint8Array));
            return Response.json(upstream);
        });
        async function read(scope: string, method = "GET") {
            const result = { status: 0, body: "", headers: {} as Record<string, string> };
            await serveCalendar({ method, url: scope.startsWith("/") ? scope : "/calendar/" + scope + "/schedule.ics" }, {
                writeHead(status: number, headers = {}) {
                    Object.assign(result, { status, headers });
                    return this;
                },
                end(body = "") { result.body = body; },
            }, "https://example.test");
            return result;
        }
        const event = { id: "evt", date: "2026-11-24", subject: { name: "Анатомия, практика" }, startMinute: 600, durationMinutes: 90,
            site: "Корпус №2", room: "Аудитория №201", roomLabel: "Корпус №2 · ауд. 201, Корпус №3 · ауд. 201" };
        upstream = { events: [event] };
        const first = await read("group/401");
        assert.equal(first.status, 200);
        const uid = first.body.replaceAll("\r\n ", "").match(/^UID:[a-f0-9]{64}@schedule\.fesmu\.ru$/m)?.[0];
        assert.ok(uid);
        assert.match(first.body, /DTSTART:20261124T000000Z/);
        assert.match(first.body, /DTEND:20261124T013000Z/);
        assert.match(first.body, /Анатомия\\, практика/);
        assert.match(first.body.replaceAll("\r\n ", ""), /LOCATION:Корпус №2 · ауд\. 201\\, Корпус №3 · ауд\. 201/);
        assert.match(requests[0], /PublicScheduleFetch.*"group":"401"/);
        assert.match(requests[0], /"omitFilterOptions":true/);
        upstream = { events: [{ ...event, roomLabel: undefined, date: "2026-11-25", status: "EVENT_STATUS_CANCELLED" }] };
        const changed = await read("group/401");
        assert.match(changed.body, /STATUS:CANCELLED/);
        assert.match(changed.body, /LOCATION:Корпус №2\\, Аудитория №201/);
        assert.equal(changed.body.replaceAll("\r\n ", "").match(/^UID:.+/m)?.[0], uid);
        assert.doesNotMatch(changed.body, /DTSTART:20261124/);

        const head = await read("group/401", "HEAD");
        assert.equal(head.status, 200);
        assert.equal(head.headers["X-Calendar-Events"], "1");
        assert.equal(head.body, "");

        upstream = {};
        for (const path of ["group/401", "/calendar/schedule.ics?group=401"]) {
            const empty = await read(path);
            assert.equal(empty.status, 200);
            assert.match(empty.body, /BEGIN:VCALENDAR/);
            assert.doesNotMatch(empty.body, /BEGIN:VEVENT/);
            assert.match(requests.at(-1)!, /PublicScheduleFetch.*"group":"401"/);
        }
        assert.equal((await read("group/" + encodeURIComponent("401/А"))).status, 200);
        assert.match(requests.at(-1)!, /PublicScheduleFetch.*"group":"401\/А"/);

        const count = requests.length;
        assert.equal((await read("timetable/one/group/401")).status, 404);
        assert.equal((await read("/calendar/schedule.ics?timetable=one&group=401")).status, 404);
        assert.equal((await read("/calendar/schedule.ics")).status, 400);
        assert.equal((await read("group/%20")).status, 400);
        assert.equal((await read("group/%")).status, 400);
        assert.equal(requests.length, count);
    } finally { await vite.close(); }
});
