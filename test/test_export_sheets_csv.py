import csv
from datetime import datetime
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "scripts"))
from export_sheets_csv import export_workbook


class CsvExportTests(unittest.TestCase):
    def test_unicode_multiline_identifiers_dates_and_zip(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "input.xlsx"
            wb = Workbook()
            ws = wb.active
            ws.title = "Dữ liệu"
            ws.append(["Mã căn", "Ghi chú", "Giá", "Ngày", "Link", "Trống"])
            ws.append(["001.06", 'Tiếng Việt, "có dấu"\nxuống dòng', 8172327510,
                       datetime(2026, 11, 27, 14, 1, 42), "https://example.com/?a=1&b=2", None])
            wb.create_sheet("Hướng dẫn").append(["Một sheet riêng"])
            wb.save(source)
            original_hash = hashlib.sha256(source.read_bytes()).digest()
            result = export_workbook(source, make_zip=True)
            folder = Path(temp) / "input_csv"
            with (folder / result["sheets"][0]["file"]).open(encoding="utf-8-sig", newline="") as handle:
                rows = list(csv.reader(handle))
            self.assertEqual(rows[1], ["001.06", 'Tiếng Việt, "có dấu"\nxuống dòng', "8172327510",
                                       "2026-11-27 14:01:42", "https://example.com/?a=1&b=2", ""])
            self.assertEqual(len(result["sheets"]), 2)
            self.assertEqual(original_hash, hashlib.sha256(source.read_bytes()).digest())
            self.assertTrue((folder / result["sheets"][0]["file"]).read_bytes().startswith(b"\xef\xbb\xbf"))
            with ZipFile(Path(temp) / "input_csv.zip") as zipped:
                self.assertEqual(len(zipped.namelist()), 3)
                self.assertIsNone(zipped.testzip())
            with self.assertRaises(FileExistsError):
                export_workbook(source)

    def test_formula_without_cached_result_does_not_silently_become_blank(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "formula.xlsx"
            wb = Workbook()
            wb.active["A1"] = "=1+1"
            wb.save(source)
            with self.assertRaisesRegex(ValueError, "Uncalculated formula"):
                export_workbook(source)
            self.assertFalse((Path(temp) / "formula_csv").exists())


if __name__ == "__main__":
    unittest.main()
