#!/usr/bin/env python3
"""Локальный анализ архива GTA и Take-Two. Python 3.9+, без внешних пакетов.

Запуск:
    python analyze.py archive.zip
    python analyze.py "D:/data/распакованная папка" --out "D:/data/отчёт"

Без аргументов читает archive.zip из корня проекта или демонстрационные CSV.
Создаёт report.html, analysis.csv и take_two.sqlite в папке result рядом
со скриптом. Повторный запуск обновляет эти три файла.

Пример использования как модуля:
    from analyze import load_tables, analyze, REVENUE
    data = analyze(load_tables("archive.zip"))
    for r in data["rows"]:
        if r["metric"] == REVENUE and r["period"] == "quarter":
            print(r["end"], r["value"], r["yoy_pct"])

Пример запроса к take_two.sqlite:
    SELECT date, entity, qualifier, value
    FROM analysis WHERE metric = 'units_sold_in_cumulative'
    ORDER BY date DESC;

Исходные таблицы названы как файлы без .csv. В них сохранены исходные
строки, включая ведущие нули идентификаторов. В analysis числовые столбцы
имеют тип NUMERIC. Денежные значения указаны в долларах, тиражи в копиях.
"""
import argparse
import csv
import io
import json
import re
import sqlite3
import tempfile
import zipfile
from collections import defaultdict
from contextlib import closing
from datetime import date
from decimal import Decimal, DecimalException, ROUND_HALF_UP
from pathlib import Path

FIGURES = "gta_reported_figures"
FACTS = "taketwo_reported_financial_facts"
RELEASES = "gta_release_dates"
REVENUE = "RevenueFromContractWithCustomerExcludingAssessedTax"
REQUIRED = {
    FIGURES: ("title metric value_reported scale_reported scale_multiplier_derived "
              "value_normalized_derived value_qualifier unit source_date measurement_start "
              "measurement_end measurement_date_precision accession_number"),
    FACTS: ("concept value unit period_start period_end filed_date period_type_derived "
            "accession_number selected_for_chart_derived"),
    RELEASES: "title platform region release_date date_status source_date source_document_id",
}
EXTRA = ("cohort", "coverage", "data_dictionary", "qa_results", "source_licences", "sources")
SCALE = {"units": 1, "millions": 10**6, "billions": 10**9}
NUMBERS = {"value", "prior_value", "change", "yoy_pct"}
LIMIT = 32 * 1024 * 1024


def parse_table(name, raw):
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    fields = reader.fieldnames or []
    missing = set(REQUIRED.get(name, "").split()) - set(fields)
    if missing:
        raise ValueError(f"{name}.csv — нет столбцов {', '.join(sorted(missing))}")
    if (not fields or len(set(k.lower() for k in fields)) != len(fields)
            or any(not re.fullmatch(r"[a-zA-Z_]\w*", k) for k in fields)):
        raise ValueError(f"{name}.csv — некорректные или повторяющиеся заголовки")
    rows = []
    for row in reader:
        if None in row or None in row.values():
            raise ValueError(f"{name}.csv, строка {reader.line_num} — неверное число полей")
        rows.append(row)
    if not rows and name in REQUIRED:
        raise ValueError(f"{name}.csv — пустая таблица")
    return rows


def load_tables(source):
    """Читает только известные CSV. Файлы из ZIP на диск не извлекаются."""
    path, tables = Path(source), {}
    names = [*REQUIRED, *EXTRA]
    if path.is_dir():
        for name in names:
            file = path / (name + ".csv")
            if file.is_file():
                if file.stat().st_size > LIMIT:
                    raise ValueError(f"Файл {file.name} превышает 32 МиБ")
                tables[name] = parse_table(name, file.read_bytes())
    else:
        with zipfile.ZipFile(path) as archive:
            for name in names:
                files = [f for f in archive.infolist() if not f.is_dir()
                         and f.filename.rsplit("/", 1)[-1] == name + ".csv"]
                if len(files) > 1:
                    raise ValueError(f"В архиве несколько файлов {name}.csv")
                if files:
                    if files[0].file_size > LIMIT:
                        raise ValueError(f"Файл {name}.csv превышает 32 МиБ")
                    tables[name] = parse_table(name, archive.read(files[0]))
    missing = [k + ".csv" for k in REQUIRED if k not in tables]
    if missing:
        raise ValueError("Отсутствуют обязательные файлы " + ", ".join(missing))
    return tables


def number(text):
    value = Decimal(text)
    if not value.is_finite() or value.copy_abs() > 10**18:
        raise ValueError("Недопустимое число")
    return int(value) if value == value.to_integral_value() else float(value)


def check_row(row, keys, dates):
    for key in keys.split():
        if not row[key].strip():
            raise ValueError(f"Не заполнено поле {key}")
    for key in dates.split():
        if row.get(key):
            if date.fromisoformat(row[key]).isoformat() != row[key]:
                raise ValueError(f"Ожидалась дата ГГГГ-ММ-ДД в {key}")


def fact_period(row):
    kind = row["period_type_derived"]
    start, end = row["period_start"], row["period_end"]
    if kind == "instant":
        if start:
            raise ValueError("У показателя на дату задано начало интервала")
        return kind
    if not start or start > end:
        raise ValueError("Неверные границы периода")
    if kind == "year_to_date":
        # Делим YTD по длине интервала, чтобы не смешать полугодие и 9 месяцев.
        return {("04-01", "09-30"): "ytd6", ("04-01", "12-31"): "ytd9"}.get(
            (start[5:], end[5:]), "unclassified")
    return kind if kind in ("annual", "quarter") else "unclassified"


def selected_facts(facts):
    """Проверяет флаг отбора по датам публикаций. Две версии не суммируются."""
    groups = defaultdict(list)
    for i, row in enumerate(facts, 2):
        try:
            check_row(row, "concept unit value period_end filed_date accession_number",
                      "period_start period_end filed_date")
            expected = "USD/shares" if row["concept"] == "EarningsPerShareDiluted" else "USD"
            if row["unit"] != expected:
                raise ValueError(f"Для {row['concept']} ожидается единица {expected}")
            number(row["value"])
            fact_period(row)
            if row["selected_for_chart_derived"].lower() not in ("true", "false"):
                raise ValueError("Неверный флаг отбора")
        except (ValueError, DecimalException) as exc:
            raise ValueError(f"{FACTS}.csv, строка {i} — {exc}") from exc
        key = (row["concept"], row["unit"], row["period_start"], row["period_end"])
        groups[key].append(row)
    def revision(r):
        return r["filed_date"], r["accession_number"]

    for key, group in groups.items():
        selected = [r for r in group if r["selected_for_chart_derived"].lower() == "true"]
        if len(selected) != 1 or revision(selected[0]) != max(map(revision, group)):
            raise ValueError(f"Неоднозначный выбор последней версии для {key}")
        yield selected[0]


def observation(section, entity, metric, period, start, end, value, unit, qualifier,
                filed, accession, basis="", scope="", exclusion="", url="", as_of=""):
    return dict(section=section, entity=entity, metric=metric, period=period,
                date=filed if section == "games" else end, start=start, end=end,
                value=value, unit=unit, qualifier=qualifier, prior_value=None,
                change=None, yoy_pct=None, filed=filed, accession=accession,
                basis=basis, scope=scope, exclusion=exclusion, url=url, as_of=as_of)


def figure(row):
    check_row(row, "title metric value_qualifier unit source_date",
              "source_date measurement_start measurement_end as_of_date")
    expected_unit = "USD" if row["metric"].endswith("_sales") or row["metric"] == "net_bookings" else "units"
    if row["unit"] != expected_unit:
        raise ValueError(f"Для {row['metric']} ожидается единица {expected_unit}")
    multiplier = SCALE.get(row["scale_reported"])
    if not multiplier or multiplier != number(row["scale_multiplier_derived"]):
        raise ValueError("Неверный множитель")
    normalized = Decimal(row["value_reported"]) * multiplier
    if normalized != Decimal(row["value_normalized_derived"]):
        raise ValueError("Ошибка пересчёта масштаба")
    bookings = row["metric"] == "net_bookings"
    period = row["measurement_date_precision"]
    if bookings:
        period = {"fiscal_year": "annual", "quarter": "quarter"}.get(period)
        if (not period or not row["measurement_start"] or not row["measurement_end"]
                or row["measurement_start"] > row["measurement_end"]):
            raise ValueError("Неизвестный период Net Bookings")
    else:
        period = "cumulative" if row["metric"].endswith("_cumulative") else "launch"
    return observation("finance" if bookings else "games", row["title"], row["metric"],
                       period, row["measurement_start"], row["measurement_end"],
                       number(normalized), row["unit"], row["value_qualifier"],
                       row["source_date"], row["accession_number"], row.get("basis", ""),
                       row.get("geographic_scope", ""), row.get("scope_exclusions_as_stated", ""),
                       row.get("source_url", ""), row.get("as_of_date", ""))


def previous_year(iso):
    return f"{int(iso[:4])-1:04d}{iso[4:]}" if iso else ""


def compare_years(rows):
    """Берём совпадающие границы годом ранее. Для убытка в базе показываем разницу."""
    index = {}
    for row in rows:
        if row["section"] != "finance" or row["period"] == "unclassified":
            continue
        key = (row["entity"], row["metric"], row["period"], row["unit"],
               row["start"], row["end"])
        if key in index:
            raise ValueError(f"Дублируется финансовый показатель {key}")
        index[key] = row
    for key, row in index.items():
        prior = index.get((*key[:4], previous_year(row["start"]), previous_year(row["end"])))
        if not prior or prior["qualifier"] != "exact" or row["qualifier"] != "exact":
            continue
        base = Decimal(str(prior["value"]))
        delta = Decimal(str(row["value"])) - base
        row["prior_value"], row["change"] = prior["value"], number(delta)
        if base > 0:
            rate = (100 * delta / base).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            row["yoy_pct"] = float(rate)


def analyze(tables):
    """Возвращает JSON-совместимые ряды для отчёта, SQLite и CSV."""
    rows = []
    for row in selected_facts(tables[FACTS]):
        rows.append(observation("finance", "Take-Two consolidated", row["concept"],
                                fact_period(row), row["period_start"], row["period_end"],
                                number(row["value"]), row["unit"], "exact",
                                row["filed_date"], row["accession_number"]))
    selected_count = len(rows)
    for i, row in enumerate(tables[FIGURES], 2):
        try:
            rows.append(figure(row))
        except (ValueError, DecimalException) as exc:
            raise ValueError(f"{FIGURES}.csv, строка {i} — {exc}") from exc
    for i, row in enumerate(tables[RELEASES], 2):
        try:
            check_row(row, "title release_date date_status source_date", "release_date source_date")
        except ValueError as exc:
            raise ValueError(f"{RELEASES}.csv, строка {i} — {exc}") from exc
    compare_years(rows)
    return dict(rows=sorted(rows, key=lambda r: (r["date"], r["entity"], r["metric"])),
                releases=tables[RELEASES], counts={k: len(v) for k, v in tables.items()},
                selected=selected_count)


def write_csv(rows, path):
    """UTF-8 с BOM, точка с запятой и десятичная запятая для русской локали."""
    def cell(value):
        if isinstance(value, float):
            return str(value).replace(".", ",")
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
            return "'" + value
        return value
    with path.open("w", encoding="utf-8-sig", newline="") as out:
        writer = csv.writer(out, delimiter=";")
        writer.writerow(rows[0].keys())
        writer.writerows([cell(v) for v in row.values()] for row in rows)


def write_db(tables, rows, path):
    """Исходные CSV и аналитическая таблица. Имена таблиц выбираются из констант."""
    with closing(sqlite3.connect(path)) as db, db:
        for name, data in {**tables, "analysis": rows}.items():
            if not data:
                continue
            keys = list(data[0])
            fields = ", ".join(
                f'"{k}" ' + ("NUMERIC" if name == "analysis" and k in NUMBERS else "TEXT")
                for k in keys)
            db.execute(f'CREATE TABLE "{name}" ({fields})')
            slots = ", ".join("?" for _ in keys)
            db.executemany(f'INSERT INTO "{name}" VALUES ({slots})',
                           ([r[k] for k in keys] for r in data))
        db.execute("CREATE INDEX series_idx ON analysis(metric, entity, period, date)")
        db.execute("PRAGMA user_version=1")


ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DEMO = ROOT / "demo"


def render_report(result):
    """Встраивает локальные стили, JavaScript и данные в один HTML-файл."""
    template = (WEB / "report.html").read_text(encoding="utf-8")
    style = (WEB / "styles.css").read_text(encoding="utf-8")
    script = "\n".join(
        (WEB / name).read_text(encoding="utf-8")
        for name in ("dashboard.js", "chart.js", "tables.js")
    )
    template = template.replace("__STYLE__", style).replace("__SCRIPT__", script)
    # Даже строка с закрывающим тегом script остаётся текстом JSON.
    data = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return template.replace("__DATA__", data)


def save_results(tables, result, folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        tmp = Path(temp)
        (tmp / "report.html").write_text(render_report(result), encoding="utf-8")
        write_csv(result["rows"], tmp / "analysis.csv")
        write_db(tables, result["rows"], tmp / "take_two.sqlite")
        for file in tmp.iterdir():
            file.replace(folder / file.name)


def main():
    parser = argparse.ArgumentParser(description="Анализ показателей GTA, Red Dead и Take-Two")
    inputs = parser.add_mutually_exclusive_group()
    inputs.add_argument("source", nargs="?", type=Path, help="ZIP-архив или папка с CSV")
    inputs.add_argument("--demo", action="store_true", help="Использовать учебные данные")
    parser.add_argument("--out", type=Path, default=ROOT / "result",
                        help="Папка для отчёта, CSV и SQLite (по умолчанию result)")
    args = parser.parse_args()
    if args.demo:
        args.source = DEMO
    elif args.source is None:
        local = ROOT / "archive.zip"
        args.source = local if local.is_file() else DEMO
    try:
        tables = load_tables(args.source)
        result = analyze(tables)
        result["demo"] = args.source.resolve() == DEMO
        if result["demo"]:
            print("Демонстрационный режим. Все числа вымышлены.")
        save_results(tables, result, args.out)
    except (OSError, ValueError, RuntimeError, csv.Error, sqlite3.Error,
            zipfile.BadZipFile, DecimalException) as exc:
        parser.exit(1, f"Ошибка обработки {args.source} — {exc}\n")
    print(f"Источник — {args.source}")
    print(f"Финансовых записей после отбора — {result['selected']} из {len(tables[FACTS])}")
    print(f"Всего показателей в analysis — {len(result['rows'])}")
    for metric, label in ((REVENUE, "Выручка"), ("net_bookings", "Net Bookings"),
                          ("NetIncomeLoss", "Чистая прибыль / убыток")):
        series = [r for r in result["rows"] if r["metric"] == metric and r["period"] == "quarter"]
        if series:
            last = series[-1]
            yoy = last["yoy_pct"]
            suffix = f" ({yoy:+.2f}% г/г)" if yoy is not None else ""
            print(f"{label} за квартал по {last['end']} — "
                  f"{last['value']:,} {last['unit']}{suffix}")
    print(f"Отчёт, CSV и база SQLite — {args.out.resolve()}")


if __name__ == "__main__":
    main()
