import { documents, months, type Scenario } from "./demo-data";
import { currentFile, type PayslipSource } from "./model";

const files = import.meta.glob<string>("./demo-pdf/*.pdf", {
  eager: true,
  query: "?url",
  import: "default",
});

export function demoSource(scenario: Scenario): PayslipSource {
  const load = (month: number) => documents(month, scenario);
  return {
    months,
    documents: load,
    pdf(document) {
      const key = currentFile(load(document.month), document);
      return key && files[`./demo-pdf/${key}.pdf`];
    },
  };
}
