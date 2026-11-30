"""Export each XLSX sheet to its own UTF-8 BOM CSV without modifying the XLSX.

Install: python -m pip install -r requirements-csv.txt
Run:     python src/scripts/export_sheets_csv.py reports/report.xlsx --zip
"""
import argparse
import csv
from datetime import date, datetime, time
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED


def progress(message):
    try:
        print(message, flush=True)
    except UnicodeEncodeError:
        # Some Windows terminals use cp1252; only console text falls back.
        # CSV filenames and contents remain Unicode/UTF-8.
        print(message.encode("ascii", errors="backslashreplace").decode("ascii"), flush=True)


def csv_value(value):
    if value is None:
        return ""
    if isinstance(value, (datetime, time)):
        return value.isoformat(sep=" ") if isinstance(value, datetime) else value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return str(value)


def export_workbook(source, output=None, delimiter=",", overwrite=False, make_zip=False):
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise RuntimeError("Missing openpyxl. Run: python -m pip install -r requirements-csv.txt") from exc
    source = Path(source).resolve(strict=True)
    if source.suffix.lower() != ".xlsx":
        raise ValueError("Input must be an .xlsx file")
    output = Path(output).resolve() if output else source.parent / (source.stem + "_csv")
    archive = output.with_suffix(output.suffix + ".zip")
    # A failed conversion leaves no partial export folder, and never overwrites the source.
    if output.exists() and not overwrite:
        raise FileExistsError(f"Output exists: {output}. Choose --output or use --overwrite.")
    if make_zip and archive.exists() and not overwrite:
        raise FileExistsError(f"ZIP exists: {archive}. Choose --output or use --overwrite.")
    output.parent.mkdir(parents=True, exist_ok=True)
    wb = load_workbook(source, read_only=True, data_only=True)
    formulas = load_workbook(source, read_only=True, data_only=False)
    manifest = {"source": str(source), "encoding": "utf-8-sig", "delimiter": delimiter,
                "dates": "ISO 8601; no timezone conversion", "sheets": []}
    try:
        with tempfile.TemporaryDirectory(prefix=".csv_export_", dir=output.parent) as stage:
            stage = Path(stage)
            for number, ws in enumerate(wb.worksheets, 1):
                name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", ws.title).strip(" .") or "Sheet"
                filename = f"{number:02d}_{name[:100]}.csv"
                target = stage / filename
                # Keep even blank/merged cells in their original column positions.
                row_count = 0
                with target.open("w", encoding="utf-8-sig", newline="") as handle:
                    writer = csv.writer(handle, delimiter=delimiter, lineterminator="\r\n")
                    for row, raw in zip(ws.iter_rows(), formulas[ws.title].iter_rows()):
                        for cell, formula in zip(row, raw):
                            if formula.data_type == "f" and cell.value is None:
                                raise ValueError(f"Uncalculated formula: {ws.title}!{formula.coordinate}. Open the XLSX in Excel, recalculate and save before exporting.")
                        writer.writerow([csv_value(cell.value) for cell in row])
                        row_count += 1
                # Round-trip check: CSV quotes, embedded newlines and Vietnamese must survive.
                with target.open(encoding="utf-8-sig", newline="") as handle:
                    parsed_rows = 0
                    for record in csv.reader(handle, delimiter=delimiter):
                        if len(record) != ws.max_column:
                            raise ValueError(f"CSV column mismatch in {ws.title}")
                        parsed_rows += 1
                if parsed_rows != row_count:
                    raise ValueError(f"CSV row mismatch in {ws.title}")
                manifest["sheets"].append({"sheet": ws.title, "file": filename,
                                            "rows": row_count, "columns": ws.max_column})
                progress(f"{filename}: {row_count} rows x {ws.max_column} columns")
            (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            output.mkdir(parents=True, exist_ok=True)
            for item in stage.iterdir():
                os.replace(item, output / item.name)
        if make_zip:
            # Only include files from this export, never unrelated files in an existing folder.
            with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".zip", delete=False) as tmp:
                tmp_path = Path(tmp.name)
            try:
                with ZipFile(tmp_path, "w", ZIP_DEFLATED) as zipped:
                    for name in [s["file"] for s in manifest["sheets"]] + ["manifest.json"]:
                        zipped.write(output / name, name)
                os.replace(tmp_path, archive)
            finally:
                tmp_path.unlink(missing_ok=True)
        progress(f"CSV folder: {output}")
        if make_zip:
            progress(f"ZIP: {archive}")
        return manifest
    finally:
        wb.close()
        formulas.close()


def main():
    default = Path(__file__).resolve().parents[2] / "reports" / "Bao_cao_so_lieu_quy_can_2026-11-27_can_nghi_trung.xlsx"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=default)
    parser.add_argument("--output", type=Path, help="Output folder (default: next to XLSX, with _csv suffix)")
    parser.add_argument("--delimiter", choices=[",", ";", "\t"], default=",")
    parser.add_argument("--overwrite", action="store_true")
    parser.add_argument("--zip", action="store_true", dest="make_zip")
    args = parser.parse_args()
    try:
        export_workbook(args.input, args.output, args.delimiter, args.overwrite, args.make_zip)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"Export failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
