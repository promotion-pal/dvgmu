"""Verify the fictional feed and the PDF files packaged in the loader."""
import csv
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from pypdf import PdfReader

here = Path(__file__).resolve().parent
demo = here.parents[1] / "apps/fesmu/web/src/page/payslips/demo-pdf"
events = json.loads(subprocess.check_output([
    "node", "--experimental-strip-types", str(here / "events.mjs")
]))


def normalized(value):
    return "".join(str(value).lower().split())


# Check the independently pinned file digests. The integration tests also
# compare the deterministic server snapshot when publishing and downloading.
with (here / "verified-pdfs.csv").open(newline="") as manifest:
    references = {(doc, int(version), period, person, assignment, unit): pdf_hash[2:]
                  for doc, version, period, owner, person, assignment, unit, wire_hash, pdf_hash
                  in csv.reader(manifest)}
for event in events["seed"] + events["correct"]:
    if not event["File"]:
        continue
    file = here / event["File"]
    if not file.exists():
        file = demo / file.name
    d = event["Document"]
    key = (d["id"], d["version"], d["period"], event["Person"], event["Assignment"], event["Unit"])
    assert hashlib.sha256(file.read_bytes()).hexdigest() == references.pop(key), file.name
    s = d["slip"]
    rows = s["earnings"] + s["deductions"] + s["payments"]
    fields = [d["id"], d["job"], d["department"], s["employee"], "версия " + str(d["version"])]
    fields.extend(".".join(date.split("-")[::-1]) for date in
                  (d["received"], s.get("formed"), s.get("updated")) if date)
    fields.extend(r["label"] for r in rows)
    amounts = [s.get(k) for k in ("due", "take", "add", "before", "after", "salary",
                                   "paid", "balanceDue", "income")]
    amounts.extend(r.get("amount") for r in rows)
    fields.extend(f"{n//100},{n%100:02d} ₽" for n in amounts if n is not None)
    text = normalized(" ".join(page.extract_text() for page in PdfReader(file).pages))
    for value in fields:
        assert normalized(value) in text, (file.name, value)

assert not references, "Unused PDF references"

with TemporaryDirectory() as folder:
    for file in [*demo.glob("*.pdf"), *here.glob("*.pdf")]:
        run = subprocess.run(
            ["pdftoppm", "-scale-to", "620", "-png", str(file), str(Path(folder) / "page")],
            capture_output=True, check=True
        )
        assert not run.stderr, (file.name, run.stderr)

print("PDF content and rendering OK")
