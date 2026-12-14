import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../../../apps/fesmu/web/", import.meta.url));
const { createServer } = await import(createRequire(web + "package.json").resolve("vite"));

export async function portal() {
    const vite = await createServer({
        root: web, ssr: { noExternal: ["@fesmu/contract"] }, optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: false, watch: null },
    });
    try {
        const load = path => vite.ssrLoadModule("/src/" + path);
        return {
            ...await load("shared/config/departments.ts"),
            ...await load("widgets/schedula/schedula-subject-import.utils.ts"),
            ...await load("widgets/schedula/schedula-plx.utils.ts"),
            ...await load("widgets/schedula/schedula-plx-plan.utils.ts"),
            ...await load("widgets/facilities/room-import.model.ts"),
            ...await vite.ssrLoadModule("@fesmu/contract/schedula/enum/schedule.enum_pb"),
        };
    } finally {
        await vite.close();
    }
}

// В Node нет DOMParser. Дерево ElementTree передаётся штатному parsePlx портала.
class Element {
    constructor([tag, attrs, children]) {
        const [namespace, local] = tag.split("}");
        this.localName = local ?? tag;
        this.namespaceURI = local ? namespace.slice(1) : null;
        this.attributes = attrs;
        this.children = children.map(node => new Element(node));
        this.firstElementChild = this.children[0];
    }
    getAttribute(key) { return this.attributes[key] ?? null; }
    hasAttribute(key) { return Object.hasOwn(this.attributes, key); }
}

export function readPlan(ui, path, cycleFromCourse) {
    let rows;
    const original = globalThis.DOMParser;
    globalThis.DOMParser = class {
        parseFromString(text) {
            const xml = execFileSync("python3", ["-c", `
import json, sys, xml.etree.ElementTree as ET
def node(e):
    return [e.tag, e.attrib, [node(c) for c in e]]
print(json.dumps(node(ET.fromstring(sys.stdin.buffer.read().decode("utf-8"))), ensure_ascii=False))
`], { input: text, maxBuffer: 16 * 1024 * 1024 });
            const documentElement = new Element(JSON.parse(xml));
            rows = documentElement.firstElementChild?.firstElementChild?.children;
            return { documentElement, getElementsByTagNameNS: (namespace, name) =>
                rows?.filter(el => el.localName === name && (namespace === "*" || namespace === el.namespaceURI)) ?? [] };
        }
    };
    try {
        const plan = ui.parsePlx(Uint8Array.from(readFileSync(path)).buffer, cycleFromCourse);
        const roster = rows.find(row => row.localName === "ПланыКонтингент" && Number(row.attributes.Курс) === plan.course);
        const days = rows.filter(row => row.localName === "ПланыГрафикиЯчейки" && Number(row.attributes.Курс) === plan.course)
            .map(({ attributes: a }) => [a.DateElementGYP.slice(0, 10), Number(a.КодВидаДеятельности)]).sort();
        return { ...plan, days, count: Number(roster?.attributes.ЧислоОбучающихся) };
    } finally {
        if (original) globalThis.DOMParser = original;
        else delete globalThis.DOMParser;
    }
}
