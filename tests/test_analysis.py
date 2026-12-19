"""Проверка расчётов, импорта и автономного отчёта без подключения к сети."""
import csv
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path

import analyze as app


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        self.tables = app.load_tables(app.DEMO)

    def test_revision_and_year_over_year(self):
        result = app.analyze(self.tables)
        self.assertEqual(len(result["rows"]), 89)
        self.assertEqual(result["selected"], 39)
        series = [r for r in result["rows"]
                  if r["metric"] == app.REVENUE and r["period"] == "quarter"]
        self.assertEqual(len(series), 12)
        self.assertEqual(series[0]["value"], 200_000_000)
        self.assertIsNone(series[0]["change"])
        self.assertEqual(series[-1]["prior_value"], 355_000_000)
        self.assertEqual(series[-1]["change"], 55_000_000)
        self.assertEqual(series[-1]["yoy_pct"], 15.49)

    def test_nonpositive_base(self):
        for base in (-5, 0):
            with self.subTest(base=base):
                rows = [app.observation("finance", "test", "income", "quarter",
                                        f"{year}-04-01", f"{year}-06-30", value,
                                        "USD", "exact", f"{year}-08-01", str(year))
                        for year, value in [(2023, base), (2024, 10)]]
                app.compare_years(rows)
                self.assertIsNone(rows[1]["yoy_pct"])
                self.assertEqual(rows[1]["change"], 10 - base)

    def test_distinct_intervals(self):
        for end, expected in (("09-30", "ytd6"), ("12-31", "ytd9")):
            kind = app.fact_period(dict(period_start="2024-04-01",
                                        period_end="2024-" + end,
                                        period_type_derived="year_to_date"))
            self.assertEqual(kind, expected)

    def test_qualifier_preserved(self):
        rows = app.analyze(self.tables)["rows"]
        games = [row for row in rows if row["entity"] == "Coastline V"]
        self.assertEqual(len(games), 12)
        self.assertEqual(games[-1]["value"], 35_000_000)
        self.assertEqual(games[-1]["qualifier"], "nearly")
        self.assertIsNone(games[-1]["change"])

    def test_inconsistent_scale_is_rejected(self):
        self.tables[app.FIGURES][0]["value_normalized_derived"] = "9"
        with self.assertRaisesRegex(ValueError, "масштаба"):
            app.analyze(self.tables)

    def test_conflicting_versions_are_rejected(self):
        self.tables[app.FACTS][0]["selected_for_chart_derived"] = "true"
        with self.assertRaisesRegex(ValueError, "последней версии"):
            app.analyze(self.tables)

    def test_missing_header(self):
        with self.assertRaisesRegex(ValueError, "нет столбцов"):
            app.parse_table(app.FACTS, b"concept,value\nsample,5\n")

    def test_nested_zip_matches_folder(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "example.zip"
            with zipfile.ZipFile(path, "w") as archive:
                for file in app.DEMO.glob("*.csv"):
                    archive.write(file, "sample/" + file.name)
                archive.writestr("ignore.txt", "unused")
            self.assertEqual(app.load_tables(path), self.tables)
            with zipfile.ZipFile(path, "a") as archive:
                archive.write(app.DEMO / (app.FACTS + ".csv"), app.FACTS + ".csv")
            with self.assertRaisesRegex(ValueError, "несколько файлов"):
                app.load_tables(path)

    def test_safe_report_and_csv(self):
        suspicious = "</script><p>test</p>&"
        report = app.render_report({"test": suspicious})
        self.assertNotIn(suspicious, report)
        data = report.split('id="data" type="application/json">')[1].split("</script>")[0]
        self.assertEqual(json.loads(data)["test"], suspicious)
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "result.csv"
            app.write_csv([{"name": "=1+2", "value": -1.5}], path)
            with path.open(encoding="utf-8-sig", newline="") as file:
                record = next(csv.DictReader(file, delimiter=";"))
            self.assertEqual(record, {"name": "'=1+2", "value": "-1,5"})

    def test_cli_outputs(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "demo result"
            subprocess.run([sys.executable, str(app.ROOT / "analyze.py"), "--demo",
                            "--out", str(out)], cwd=td, check=True, capture_output=True)
            with closing(sqlite3.connect(out / "take_two.sqlite")) as db:
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
                self.assertEqual(db.execute("SELECT COUNT(*) FROM analysis").fetchone()[0], 89)
            with (out / "analysis.csv").open(encoding="utf-8-sig", newline="") as file:
                self.assertEqual(len(list(csv.DictReader(file, delimiter=";"))), 89)
            html = (out / "report.html").read_text(encoding="utf-8")
            self.assertIn('"demo":true', html)
            self.assertNotIn("<script src=", html)
            for tag in ("__STYLE__", "__SCRIPT__", "__DATA__"):
                self.assertNotIn(tag, html)


if __name__ == "__main__":
    unittest.main()
