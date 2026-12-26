#!/usr/bin/env python3
"""
SIGA 820 — Extractor y auditor ETL en memoria (stdlib únicamente).

Lee `docs/ISET 820 - Estudiantes-*.zip` -> `LIBRO DE NOTAS ISET 820.xlsx`
completamente en memoria (sin archivos temporales ni dependencias externas)
y genera:
  - data/seed-data-real.json   (contrato compatible con POST /api/admin/seed-import)
  - data/reporte-errores.csv   (anomalías para revisión con Secretaría)

Uso:
  .venv/bin/python scripts/generate_seed_from_zip.py
  .venv/bin/python scripts/generate_seed_from_zip.py --anonymize
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
EXCEL_EPOCH = date(1899, 12, 30)

TARGET_SHEETS = [
    "Confección2020",
    "GestiónAdministrativa2019",
    "Logística2023",
    "Multimedios2022",
    "Calidad2017",
]

DEFAULT_ZIP = Path("docs/ISET 820 - Estudiantes-20261225T225409Z-1-001.zip")
DEFAULT_OUT_JSON = Path("data/seed-data-real.json")
DEFAULT_OUT_CSV = Path("data/reporte-errores.csv")


def col_to_idx(ref: str) -> int:
    m = re.match(r"([A-Z]+)", ref)
    if not m:
        return 0
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - ord("A") + 1)
    return n


def idx_to_col(n: int) -> str:
    s = ""
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def normalize_dni(raw: str) -> tuple[str, str | None]:
    """Devuelve (dni_digitos, warning_o_error)."""
    s = (raw or "").strip()
    if not s:
        return "", None
    # Notación científica de Excel (ej: 4.3754578E7)
    if re.fullmatch(r"[-+]?\d+(?:\.\d+)?[eE][-+]?\d+", s):
        try:
            d = Decimal(s)
            if d == d.to_integral_value() and d > 0:
                digits = str(int(d))
                if 6 <= len(digits) <= 9:
                    return digits, None
                return digits, f"DNI con longitud inusual ({len(digits)} dígitos)"
        except InvalidOperation:
            pass
    # Entero decimal de Excel (ej: 12345678.0)
    if re.fullmatch(r"\d+\.0+", s):
        digits = s.split(".")[0]
        if 6 <= len(digits) <= 9:
            return digits, None
        return digits, f"DNI con longitud inusual ({len(digits)} dígitos)"
    digits = re.sub(r"\D+", "", s)
    if not digits:
        return "", f"DNI inválido no numérico: {s!r}"
    if len(digits) < 6 or len(digits) > 9:
        return digits, f"DNI con longitud inusual ({len(digits)} dígitos)"
    return digits, None


def parse_name(raw: str) -> tuple[str, str, str | None]:
    """Divide 'Apellido, Nombre' tolerando comas dobles o ausentes."""
    s = re.sub(r"\s+", " ", (raw or "").strip())
    if not s:
        return "", "", None
    warning = None
    if ",," in s:
        warning = "Nombre con doble coma"
        s = re.sub(r",+", ",", s)
    if "," in s:
        parts = [p.strip() for p in s.split(",", 1)]
        apellido = parts[0] or "Sin Apellido"
        nombre = parts[1] or "Sin Nombre"
        return apellido, nombre, warning
    parts = s.split(" ")
    if len(parts) >= 2:
        return parts[0], " ".join(parts[1:]), "Nombre sin coma separadora"
    return s, "Sin Nombre", "Nombre incompleto"


def parse_cohorte(raw: str) -> int | None:
    s = (raw or "").strip()
    if not s:
        return None
    try:
        val = int(round(float(s.replace(",", "."))))
        if 2000 <= val <= 2030:
            return val
    except ValueError:
        pass
    m = re.search(r"(20\d{2})", s)
    if m:
        return int(m.group(1))
    return None


def parse_date_value(
    raw: str, min_year: int, max_year: int
) -> tuple[str | None, str | None]:
    """
    Convierte fecha serial de Excel o string a ISO YYYY-MM-DD.
    Devuelve (iso_date_o_None, error_o_None).
    """
    s = (raw or "").strip()
    if not s:
        return None, None
    # Descartar placeholders vacíos conocidos
    if s in {"-", "?", "s/d", "S/D", "N/A"}:
        return None, None

    # Serial numérico de Excel
    if re.fullmatch(r"\d+(?:\.\d+)?", s):
        try:
            num = float(s)
            if 1 <= num <= 80000:
                dt = EXCEL_EPOCH + timedelta(days=int(num))
                if min_year <= dt.year <= max_year:
                    return dt.isoformat(), None
                return None, f"Fecha serial fuera de rango ({dt.isoformat()})"
            return None, f"Número no válido como fecha: {s!r}"
        except (ValueError, OverflowError):
            return None, f"Fecha serial inválida: {s!r}"

    # Formato ISO YYYY-MM-DD
    m_iso = re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", s)
    if m_iso:
        y, mo, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        try:
            dt = date(y, mo, d)
            if min_year <= dt.year <= max_year:
                return dt.isoformat(), None
            return None, f"Fecha fuera de rango ({dt.isoformat()})"
        except ValueError:
            return None, f"Fecha imposible: {s!r}"

    # Formato DD/MM/YYYY o DD-MM-YYYY o DD/MM/YY
    m_ar = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s)
    if m_ar:
        d, mo, y = int(m_ar.group(1)), int(m_ar.group(2)), int(m_ar.group(3))
        if y < 100:
            y += 2000 if y <= 35 else 1900
        try:
            dt = date(y, mo, d)
            if min_year <= dt.year <= max_year:
                return dt.isoformat(), None
            return None, f"Fecha fuera de rango ({dt.isoformat()})"
        except ValueError:
            return None, f"Fecha imposible: {s!r}"

    return None, f"Texto inválido en columna fecha: {s!r}"


def parse_grade(raw: str) -> tuple[float | None, bool, str | None]:
    """
    Devuelve (nota_float_o_None, es_ausente, error_o_None).
    """
    s = (raw or "").strip()
    if not s or s in {"-", "?"}:
        return None, False, None
    low = s.lower()
    if low in {"aus", "aus.", "ausente", "a"}:
        return None, True, None

    norm = s.replace(",", ".")
    if re.fullmatch(r"\d+(?:\.\d+)?", norm):
        val = float(norm)
        if 1.0 <= val <= 10.0:
            # Conservar entero limpio si aplica (7.0 -> 7)
            return round(val, 2), False, None
        return None, False, f"Nota fuera de escala 1-10: {s!r}"

    return None, False, f"Nota corrupta o no numérica: {s!r}"


def normalize_condition(raw: str) -> tuple[str | None, str | None, str | None]:
    """
    Mapea la condición del Excel a (condicion_canonica, instancia_canonica, error).
    """
    s = re.sub(r"\s+", " ", (raw or "").strip())
    if not s or s in {"-", "?"}:
        return None, None, None
    low = s.lower()
    if low.startswith("prom"):
        return "Promocionada", "CURSADA", None
    if low.startswith("curs") or low.startswith("reg"):
        return "Cursada", "CURSADA", None
    if low.startswith("fin"):
        return "Final", "FINAL", None
    if low.startswith("lib"):
        return "Libre", "LIBRE", None
    if low.startswith("equiv"):
        return "Equivalencia", "EQUIVALENCIA", None
    if low.startswith("desap") or low.startswith("no ap") or low == "recursar":
        return "Desaprobada", "CURSADA", None
    if low.startswith("aus"):
        return "Ausente", "FINAL", None
    return None, None, f"Condición desconocida: {s!r}"


def validate_condition_and_grade(
    condicion: str, nota: float | None, is_ausente: bool
) -> tuple[str, float | None, bool, str | None]:
    """
    Valida coherencia entre condición y nota según reglas de SIGA 820.
    Devuelve (condicion_final, nota_final, ausente_final, error_bloqueante_o_None).
    """
    if condicion == "Ausente":
        if nota is not None:
            return condicion, None, True, f"Condición Ausente con nota numérica ({nota})"
        return "Ausente", None, True, None

    if is_ausente:
        # 'Aus.' cargado en la celda de nota
        if condicion in {"Promocionada", "Final", "Libre", "Equivalencia"}:
            return (
                condicion,
                None,
                True,
                f"Contradicción: condición {condicion} con marca Ausente en nota",
            )
        return "Ausente", None, True, None

    if condicion == "Promocionada":
        if nota is None:
            return condicion, None, False, "Promocionada sin nota"
        if nota < 7:
            return condicion, nota, False, f"Promocionada con nota menor a 7 ({nota})"
        return condicion, nota, False, None

    if condicion in {"Final", "Libre"}:
        if nota is None:
            return condicion, None, False, f"{condicion} sin nota"
        if nota < 4:
            return condicion, nota, False, f"{condicion} aprobado con nota menor a 4 ({nota})"
        return condicion, nota, False, None

    if condicion == "Cursada":
        # En el Excel histórico a veces Cursada trae nota 4..10 o no trae nota
        if nota is not None and nota < 4:
            return condicion, nota, False, f"Cursada regular con nota menor a 4 ({nota})"
        return condicion, nota, False, None

    if condicion == "Desaprobada":
        if nota is not None and nota >= 4:
            return condicion, nota, False, f"Desaprobada con nota >= 4 ({nota})"
        return condicion, nota, False, None

    if condicion == "Equivalencia":
        # Equivalencia puede tener nota o venir sin nota
        return condicion, nota, False, None

    return condicion, nota, False, None


def clean_text(raw: str) -> str | None:
    s = re.sub(r"\s+", " ", (raw or "").strip())
    if not s or s in {"-", "?"}:
        return None
    return s


def anonymize_identity(dni: str, salt: str = "siga820-anon-v1") -> tuple[str, str, str]:
    digest = hashlib.sha256(f"{salt}:{dni}".encode("utf-8")).hexdigest()
    pseudo_num = (int(digest[:8], 16) % 8999999) + 1000000
    pseudo_dni = f"90{pseudo_num:07d}"[:8]
    tag = digest[8:12].upper()
    return pseudo_dni, f"Apellido_{tag}", f"Estudiante_{tag}"


def read_xlsx_from_zip(zip_path: Path) -> tuple[dict[str, list[dict[int, str]]], str]:
    with zipfile.ZipFile(zip_path) as z:
        xlsx_candidates = [n for n in z.namelist() if n.lower().endswith(".xlsx")]
        if not xlsx_candidates:
            raise FileNotFoundError(f"No se encontró archivo .xlsx dentro de {zip_path}")
        xlsx_name = xlsx_candidates[0]
        with z.open(xlsx_name) as f:
            with zipfile.ZipFile(f) as xz:
                wb = ET.fromstring(xz.read("xl/workbook.xml"))
                rels = ET.fromstring(xz.read("xl/_rels/workbook.xml.rels"))
                rid_to_target = {
                    rel.attrib["Id"]: rel.attrib["Target"] for rel in rels
                }

                shared_strings: list[str] = []
                if "xl/sharedStrings.xml" in xz.namelist():
                    ss_root = ET.fromstring(xz.read("xl/sharedStrings.xml"))
                    for si in ss_root.findall("m:si", NS):
                        shared_strings.append(
                            "".join(t.text or "" for t in si.findall(".//m:t", NS))
                        )

                def get_cell_text(cell: ET.Element) -> str:
                    t = cell.attrib.get("t")
                    if t == "inlineStr":
                        return "".join(
                            x.text or "" for x in cell.findall(".//m:t", NS)
                        )
                    v = cell.find("m:v", NS)
                    if v is None or v.text is None:
                        return ""
                    if t == "s":
                        return shared_strings[int(v.text)]
                    return v.text

                sheets_data: dict[str, list[dict[int, str]]] = {}
                for sh in wb.findall(".//m:sheet", NS):
                    sheet_name = sh.attrib["name"]
                    if sheet_name not in TARGET_SHEETS:
                        continue
                    rid = sh.attrib[REL_NS]
                    target = rid_to_target[rid]
                    if not target.startswith("xl/"):
                        target = "xl/" + target.lstrip("/")
                    root = ET.fromstring(xz.read(target))
                    rows_out: list[dict[int, str]] = []
                    for row in root.findall(".//m:sheetData/m:row", NS):
                        rnum = int(row.attrib["r"])
                        cells: dict[int, str] = {"_row": str(rnum)}  # type: ignore[dict-item]
                        for c in row.findall("m:c", NS):
                            ref = c.attrib.get("r", "")
                            if not ref:
                                continue
                            val = get_cell_text(c)
                            if val != "":
                                cells[col_to_idx(ref)] = val
                        rows_out.append(cells)
                    sheets_data[sheet_name] = rows_out
                return sheets_data, xlsx_name


def extract_seed_data(
    zip_path: Path, anonymize: bool = False
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    sheets_data, xlsx_name = read_xlsx_from_zip(zip_path)

    errors: list[dict[str, Any]] = []
    errores_por_tipo: Counter[str] = Counter()

    def log_error(
        hoja: str,
        fila: int,
        columna: str,
        tipo: str,
        severidad: str,
        detalle: str,
        valor: str = "",
        dni_ref: str = "",
    ) -> None:
        errores_por_tipo[tipo] += 1
        errors.append(
            {
                "hoja": hoja,
                "fila": fila,
                "columna": columna,
                "tipo": tipo,
                "severidad": severidad,
                "dni_ref": "ANONIMIZADO" if anonymize and dni_ref else dni_ref,
                "valor_crudo": valor,
                "detalle": detalle,
            }
        )

    estudiantes_by_dni: dict[str, dict[str, Any]] = {}
    inscripciones_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    calificaciones: list[dict[str, Any]] = []
    cal_dedupe: set[tuple[Any, ...]] = set()
    por_carrera: dict[str, dict[str, int]] = {}
    carreras_por_dni: dict[str, set[str]] = defaultdict(set)
    total_filas_leidas = 0

    for sheet_name in TARGET_SHEETS:
        rows = sheets_data.get(sheet_name, [])
        row_map: dict[int, dict[int, str]] = {
            int(r["_row"]): r for r in rows  # type: ignore[index]
        }
        r4 = row_map.get(4, {})
        r5 = row_map.get(5, {})
        r6 = row_map.get(6, {})

        # Detectar columna "Nacimiento" en fila 6 (límite estricto para cortar materias)
        nac_col = None
        for col_idx, text in r6.items():
            if isinstance(col_idx, int) and "nac" in text.strip().lower():
                nac_col = col_idx
                break
        if nac_col is None:
            raise ValueError(
                f"No se encontró la columna 'Nacimiento' en la fila 6 de {sheet_name}"
            )

        # Mapear materias desde R5/R4 estrictamente antes de nac_col
        subjects: list[tuple[int, int, str]] = []
        for col_idx in sorted(k for k in r5.keys() if isinstance(k, int)):
            if col_idx < 4 or col_idx >= nac_col:
                continue
            raw_num = r5.get(col_idx, "").strip()
            if not raw_num:
                continue
            try:
                num = int(round(float(raw_num)))
            except ValueError:
                continue
            subj_name = clean_text(r4.get(col_idx, "")) or f"UC {num}"
            subjects.append((col_idx, num, subj_name))

        stats_carrera = {
            "filas": 0,
            "inscripciones": 0,
            "calificaciones": 0,
            "egresados": 0,
            "duplicadosIntraCarrera": 0,
            "errores": 0,
        }
        seen_dnis_in_sheet: set[str] = set()

        for rnum in sorted(row_map.keys()):
            if rnum < 8:
                continue
            row = row_map[rnum]

            raw_cohorte = row.get(1, "").strip()
            raw_name = row.get(2, "").strip()
            raw_dni = row.get(3, "").strip()

            # Verificar si la fila contiene algún dato de cursada/nota/nacimiento
            has_subject_data = any(
                row.get(c, "").strip() or row.get(c + 1, "").strip() or row.get(c + 2, "").strip()
                for c, _, _ in subjects
            )
            has_nac_data = any(
                row.get(nac_col + offset, "").strip() for offset in range(7)
            )
            if not raw_cohorte and not raw_name and not raw_dni and not has_subject_data and not has_nac_data:
                continue

            total_filas_leidas += 1
            stats_carrera["filas"] += 1

            dni_norm, dni_warn = normalize_dni(raw_dni)
            apellido, nombre, name_warn = parse_name(raw_name)

            # Fila huérfana sin identidad
            if not dni_norm:
                if raw_name or has_subject_data or raw_cohorte:
                    stats_carrera["errores"] += 1
                    log_error(
                        sheet_name,
                        rnum,
                        "C",
                        "FILA_HUERFANA_SIN_DNI",
                        "BLOQUEANTE",
                        "Fila con actividad académica pero sin DNI válido; omitida de importación.",
                        valor=raw_dni or raw_name or raw_cohorte,
                    )
                continue

            if dni_warn:
                log_error(
                    sheet_name, rnum, "C", "DNI_FORMATO_INUSUAL", "ADVERTENCIA", dni_warn, raw_dni, dni_norm
                )
            if name_warn:
                log_error(
                    sheet_name, rnum, "B", "NOMBRE_FORMATO", "ADVERTENCIA", name_warn, "", dni_norm
                )

            if not raw_name:
                apellido = "Sin Apellido"
                nombre = "Sin Nombre"
                stats_carrera["errores"] += 1
                log_error(
                    sheet_name,
                    rnum,
                    "B",
                    "FILA_SIN_NOMBRE",
                    "ADVERTENCIA",
                    "Estudiante con DNI pero sin apellido y nombres.",
                    "",
                    dni_norm,
                )

            # Cohorte
            cohorte = parse_cohorte(raw_cohorte)
            if cohorte is None:
                cohorte = int(sheet_name[-4:]) if sheet_name[-4:].isdigit() else 2024
                log_error(
                    sheet_name,
                    rnum,
                    "A",
                    "COHORTE_INVALIDA",
                    "ADVERTENCIA",
                    f"Cohorte ausente o inválida; se asignó {cohorte} provisionalmente.",
                    raw_cohorte,
                    dni_norm,
                )

            # Datos de nacimiento relativos a nac_col
            raw_fnac = row.get(nac_col, "").strip()
            fecha_nac, fnac_err = parse_date_value(raw_fnac, 1920, 2016)
            if fnac_err:
                stats_carrera["errores"] += 1
                log_error(
                    sheet_name,
                    rnum,
                    idx_to_col(nac_col),
                    "FECHA_NACIMIENTO_INVALIDA",
                    "ADVERTENCIA",
                    fnac_err,
                    raw_fnac,
                    dni_norm,
                )
            ciudad_nac = clean_text(row.get(nac_col + 1, ""))
            provincia_nac = clean_text(row.get(nac_col + 2, ""))
            pais_nac = clean_text(row.get(nac_col + 3, "")) or "Argentina"

            # Estado y egreso (nac_col + 4 = Estado, nac_col + 6 = Egreso)
            raw_estado = row.get(nac_col + 4, "").strip()
            raw_egreso = row.get(nac_col + 6, "").strip()
            estado = "EGRESADO" if "egres" in raw_estado.lower() else "REGULAR"
            fecha_egreso = None
            if estado == "EGRESADO" and raw_egreso:
                fecha_egreso, eg_err = parse_date_value(raw_egreso, 2014, 2028)
                if eg_err:
                    log_error(
                        sheet_name,
                        rnum,
                        idx_to_col(nac_col + 6),
                        "FECHA_EGRESO_INVALIDA",
                        "ADVERTENCIA",
                        eg_err,
                        raw_egreso,
                        dni_norm,
                    )

            # Aplicar anonimización opcional
            out_dni = dni_norm
            out_apellido = apellido
            out_nombre = nombre
            if anonymize:
                out_dni, out_apellido, out_nombre = anonymize_identity(dni_norm)
                ciudad_nac = "Trelew" if ciudad_nac else None
                provincia_nac = "Chubut" if provincia_nac else None
                pais_nac = "Argentina"

            # Detectar duplicado intra-carrera
            is_dup_intra = dni_norm in seen_dnis_in_sheet
            if is_dup_intra:
                stats_carrera["duplicadosIntraCarrera"] += 1
                log_error(
                    sheet_name,
                    rnum,
                    "C",
                    "DUPLICADO_INTRA_CARRERA",
                    "ADVERTENCIA",
                    "Mismo DNI registrado más de una vez en esta hoja; se fusionan calificaciones no duplicadas.",
                    "",
                    dni_norm,
                )
            else:
                seen_dnis_in_sheet.add(dni_norm)

            # Upsert estudiante (soporta multi-carrera)
            if out_dni not in estudiantes_by_dni:
                estudiantes_by_dni[out_dni] = {
                    "dni": out_dni,
                    "apellido": out_apellido,
                    "nombre": out_nombre,
                    "fechaNacimiento": fecha_nac,
                    "ciudadNacimiento": ciudad_nac,
                    "provinciaNacimiento": provincia_nac,
                    "paisNacimiento": pais_nac,
                    "condicionIngreso": "SECUNDARIO_COMPLETO",
                    "trayectoIntroductorio": True,
                }
            else:
                existing_est = estudiantes_by_dni[out_dni]
                if not existing_est["fechaNacimiento"] and fecha_nac:
                    existing_est["fechaNacimiento"] = fecha_nac
                if not existing_est["ciudadNacimiento"] and ciudad_nac:
                    existing_est["ciudadNacimiento"] = ciudad_nac
                if not existing_est["provinciaNacimiento"] and provincia_nac:
                    existing_est["provinciaNacimiento"] = provincia_nac

            carreras_por_dni[out_dni].add(sheet_name)

            # Inscripción a carrera
            ic_key = (out_dni, sheet_name)
            if ic_key not in inscripciones_by_key:
                inscripciones_by_key[ic_key] = {
                    "dni": out_dni,
                    "planCodigo": sheet_name,
                    "cohorte": cohorte,
                    "estado": estado,
                    "fechaEgreso": fecha_egreso,
                }
                stats_carrera["inscripciones"] += 1
                if estado == "EGRESADO":
                    stats_carrera["egresados"] += 1
            else:
                # Si alguna fila duplicada está marcada como EGRESADO o tiene cohorte anterior, conservar
                existing_ic = inscripciones_by_key[ic_key]
                if cohorte < existing_ic["cohorte"]:
                    existing_ic["cohorte"] = cohorte
                if estado == "EGRESADO":
                    existing_ic["estado"] = "EGRESADO"
                    if not existing_ic["fechaEgreso"] and fecha_egreso:
                        existing_ic["fechaEgreso"] = fecha_egreso

            # Recorrer materias estrictamente antes de nac_col
            for c_idx, mat_num, _mat_name in subjects:
                raw_cond = row.get(c_idx, "").strip()
                raw_fecha = row.get(c_idx + 1, "").strip()
                raw_nota = row.get(c_idx + 2, "").strip()

                if not raw_cond and not raw_fecha and not raw_nota:
                    continue

                # Limpiar placeholders solos
                if raw_cond in {"-", "?"} and not raw_fecha and not raw_nota:
                    continue

                cond_norm, inst_norm, cond_err = normalize_condition(raw_cond)
                if cond_err:
                    stats_carrera["errores"] += 1
                    log_error(
                        sheet_name,
                        rnum,
                        idx_to_col(c_idx),
                        "CONDICION_INVALIDA",
                        "BLOQUEANTE",
                        f"UC {mat_num}: {cond_err}",
                        raw_cond,
                        dni_norm,
                    )
                    continue

                # Si no hay condición pero sí fecha o nota
                if cond_norm is None:
                    if raw_nota or raw_fecha:
                        stats_carrera["errores"] += 1
                        log_error(
                            sheet_name,
                            rnum,
                            idx_to_col(c_idx),
                            "CALIFICACION_SIN_CONDICION",
                            "BLOQUEANTE",
                            f"UC {mat_num}: Hay nota/fecha pero falta la condición.",
                            f"fecha={raw_fecha!r} nota={raw_nota!r}",
                            dni_norm,
                        )
                    continue

                nota_val, is_aus, nota_err = parse_grade(raw_nota)
                if nota_err:
                    stats_carrera["errores"] += 1
                    log_error(
                        sheet_name,
                        rnum,
                        idx_to_col(c_idx + 2),
                        "NOTA_INVALIDA",
                        "BLOQUEANTE",
                        f"UC {mat_num} ({cond_norm}): {nota_err}",
                        raw_nota,
                        dni_norm,
                    )
                    continue

                fecha_iso, fecha_err = parse_date_value(raw_fecha, 1990, 2028)
                if fecha_err:
                    stats_carrera["errores"] += 1
                    log_error(
                        sheet_name,
                        rnum,
                        idx_to_col(c_idx + 1),
                        "FECHA_CALIFICACION_INVALIDA",
                        "ADVERTENCIA",
                        f"UC {mat_num} ({cond_norm}): {fecha_err} (se importa sin fecha para revisión).",
                        raw_fecha,
                        dni_norm,
                    )

                final_cond, final_nota, final_aus, val_err = validate_condition_and_grade(
                    cond_norm, nota_val, is_aus
                )
                if val_err:
                    stats_carrera["errores"] += 1
                    log_error(
                        sheet_name,
                        rnum,
                        idx_to_col(c_idx + 2),
                        "INCONSISTENCIA_NOTA_CONDICION",
                        "BLOQUEANTE",
                        f"UC {mat_num}: {val_err}",
                        f"{raw_cond} | {raw_nota}",
                        dni_norm,
                    )
                    continue

                if final_cond == "Ausente" and inst_norm == "CURSADA":
                    inst_final = "CURSADA"
                else:
                    inst_final = inst_norm or "CURSADA"

                dedupe_key = (
                    out_dni,
                    sheet_name,
                    mat_num,
                    inst_final,
                    final_cond,
                    fecha_iso or "",
                    final_nota if final_nota is not None else -1,
                )
                if dedupe_key in cal_dedupe:
                    continue
                cal_dedupe.add(dedupe_key)

                calificaciones.append(
                    {
                        "dni": out_dni,
                        "planCodigo": sheet_name,
                        "materiaNumero": mat_num,
                        "instancia": inst_final,
                        "condicion": final_cond,
                        "nota": final_nota,
                        "ausente": final_aus,
                        "fecha": fecha_iso,
                        "libroFolio": None,
                        "resolucionEquivalencia": None,
                        "observaciones": (
                            f"Fecha original inválida ({raw_fecha})" if fecha_err else None
                        ),
                    }
                )
                stats_carrera["calificaciones"] += 1

        por_carrera[sheet_name] = stats_carrera

    estudiantes_multi = sum(1 for s in carreras_por_dni.values() if len(s) > 1)
    rbac_permisos = build_default_rbac_seed()

    payload = {
        "version": "1.0",
        "source": xlsx_name,
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "stats": {
            "totalFilasLeidas": total_filas_leidas,
            "estudiantesUnicos": len(estudiantes_by_dni),
            "estudiantesMultiCarrera": estudiantes_multi,
            "inscripcionesValidas": len(inscripciones_by_key),
            "calificacionesValidas": len(calificaciones),
            "rbacPermisos": len(rbac_permisos),
            "erroresDetectados": len(errors),
            "erroresPorTipo": dict(sorted(errores_por_tipo.items())),
            "porCarrera": por_carrera,
            "anonimizado": anonymize,
        },
        "estudiantes": list(estudiantes_by_dni.values()),
        "inscripciones": list(inscripciones_by_key.values()),
        "calificaciones": calificaciones,
        "rbacPermisos": rbac_permisos,
    }
    return payload, errors


RBAC_ALL_PERMISOS: tuple[str, ...] = (
    "trayectoria:ver_propia",
    "trayectoria:ver_todos",
    "planes:ver",
    "constancia:emitir",
    "cursadas:inscribir",
    "finales:inscribir",
    "inscripciones:excepcion",
    "ventanas:gestionar",
    "catedras:ver",
    "docente_privacidad:editar",
    "calificaciones:cargar",
    "docentes_contacto:ver_completo",
    "documentos:subir",
    "documentos:ver_todos",
    "documentos:validar",
    "estudiantes:gestionar",
    "mesas:gestionar",
    "estadisticas:ver",
    "auditoria:ver",
    "usuarios:gestionar",
    "catedras:administrar",
    "sistema:seed_y_backup",
    "rbac:gestionar",
)

RBAC_DEFAULT_ROLE_PERMISSIONS: dict[str, set[str]] = {
    "ESTUDIANTE": {
        "trayectoria:ver_propia",
        "planes:ver",
        "constancia:emitir",
        "cursadas:inscribir",
        "finales:inscribir",
        "documentos:subir",
    },
    "DOCENTE": {
        "planes:ver",
        "catedras:ver",
        "docente_privacidad:editar",
        "calificaciones:cargar",
    },
    "SECRETARIA": {
        "trayectoria:ver_todos",
        "planes:ver",
        "constancia:emitir",
        "cursadas:inscribir",
        "finales:inscribir",
        "inscripciones:excepcion",
        "ventanas:gestionar",
        "catedras:ver",
        "calificaciones:cargar",
        "docentes_contacto:ver_completo",
        "documentos:subir",
        "documentos:ver_todos",
        "documentos:validar",
        "estudiantes:gestionar",
        "mesas:gestionar",
        "estadisticas:ver",
        "auditoria:ver",
    },
    "ADMIN": set(RBAC_ALL_PERMISOS),
    "AUDITORIA": {
        "trayectoria:ver_todos",
        "planes:ver",
        "constancia:emitir",
        "catedras:ver",
        "docentes_contacto:ver_completo",
        "documentos:ver_todos",
        "estadisticas:ver",
        "auditoria:ver",
    },
}


def build_default_rbac_seed() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for rol, granted in RBAC_DEFAULT_ROLE_PERMISSIONS.items():
        for perm in RBAC_ALL_PERMISOS:
            rows.append(
                {
                    "rol": rol,
                    "permiso": perm,
                    "habilitado": perm in granted,
                }
            )
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Genera data/seed-data-real.json y data/reporte-errores.csv desde el ZIP oficial."
    )
    parser.add_argument("--zip", "--input", dest="zip_path", type=Path, default=DEFAULT_ZIP)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--out-json", type=Path, default=DEFAULT_OUT_JSON)
    parser.add_argument("--out-csv", type=Path, default=DEFAULT_OUT_CSV)
    parser.add_argument(
        "--anonymize",
        action="store_true",
        help="Pseudonimiza DNIs y nombres antes de escribir el JSON.",
    )
    args = parser.parse_args()

    out_json = (args.out_dir / "seed-data-real.json") if args.out_dir else args.out_json
    out_csv = (args.out_dir / "reporte-errores.csv") if args.out_dir else args.out_csv

    payload, errors = extract_seed_data(args.zip_path, anonymize=args.anonymize)

    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_csv.parent.mkdir(parents=True, exist_ok=True)

    with out_json.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    fieldnames = [
        "hoja",
        "fila",
        "columna",
        "tipo",
        "severidad",
        "dni_ref",
        "valor_crudo",
        "detalle",
    ]
    with out_csv.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(errors)

    # Imprimir únicamente estadísticas agregadas (CERO PII en stdout)
    print(f"✔ Generado: {out_json}")
    print(f"✔ Generado: {out_csv}")
    print(json.dumps(payload["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
