import type { RegistrationView } from "@fesmu/contract/fesmu/campus/dormitory/service/dormitory.service_pb";
import { dateKey, formatDutyDate } from "./dormitory.utils";

export function printDutyFloor(title: string, registrations: RegistrationView[]) {
  const escapeHtml = (value: string) =>
    value.replace(
      /[&<>"']/g,
      (character) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ??
        character,
    );
  const rows = [...registrations]
    .sort((a, b) =>
      dateKey(a.registration?.dutyDate).localeCompare(dateKey(b.registration?.dutyDate)),
    )
    .map(
      (view) =>
        `<tr><td>${escapeHtml(formatDutyDate(view.registration?.dutyDate))}</td><td>${escapeHtml(view.userDisplayName || "")}</td><td>${escapeHtml(view.dormitory?.room || "—")}</td></tr>`,
    )
    .join("");
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = title;
  frame.onload = () => {
    const target = frame.contentWindow;
    if (!target) {
      frame.remove();
      return;
    }
    target.addEventListener("afterprint", () => frame.remove(), { once: true });
    target.print();
  };
  frame.srcdoc =
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:14px Arial,sans-serif;color:#172033;padding:24px}h1{font-size:20px;margin:0 0 20px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #dbe2ea}th{color:#64748b;font-weight:600}@media print{body{padding:0}}</style></head><body><h1>${escapeHtml(title)}</h1><table><thead><tr><th>Дата</th><th>Пользователь</th><th>Комната</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  document.body.append(frame);
}
