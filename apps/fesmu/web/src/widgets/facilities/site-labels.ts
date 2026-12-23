import type { Site } from "@fesmu/contract/facilities/service/room.service_pb";

export function duplicateLabels(labels: string[]) {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const label of labels) {
        if (seen.has(label)) repeated.add(label);
        seen.add(label);
    }
    return repeated;
}

export function siteLabels(sites: Site[], alwaysShowAddress = false) {
    const repeated = duplicateLabels(sites.map(site => site.name));
    const labels = sites.map(site => [
        site.name, (alwaysShowAddress || repeated.has(site.name)) && site.address,
    ].filter(Boolean).join(" · ") + (site.archived ? " (архив)" : ""));
    const ambiguous = duplicateLabels(labels);
    return new Map(sites.map((site, i) => [site.id, ambiguous.has(labels[i]) ? `${labels[i]} · ${site.id}` : labels[i]]));
}
