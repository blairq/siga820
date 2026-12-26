#!/usr/bin/env python3
"""
ETL stdlib para migrar LIBRO DE NOTAS ISET 820.xlsx (o .zip que lo contenga)
hacia SIGA 820 (SQLite / Cloudflare D1).

Solo utiliza biblioteca estándar de Python 3 (sin dependencias pip).
Nunca imprime datos personales (DNIs ni nombres) por salida estándar.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"m": NS_MAIN, "r": NS_REL}

# Catálogo oficial de planes vigentes (nunca confiar en celdas A2 corruptas como "f" o "flores")
PLANES_OFICIALES: Dict[str, Dict[str, object]] = {
    "Confección2020": {
        "nombre": "Tecnicatura Superior en Confección de Indumentaria y Productos Textiles",
        "total_materias": 28,
    },
    "GestiónAdministrativa2019": {
        "nombre": "Tecnicatura Superior en Gestión Administrativa orientada a la Producción",
        "total_materias": 22,
    },
    "Logística2023": {
        "nombre": "Tecnicatura Superior en Logística",
        "total_materias": 24,
    },
    "Multimedios2022": {
        "nombre": "Tecnicatura Superior en Producción de Multimedios",
        "total_materias": 20,
    },
    "Calidad2017": {
        "nombre": "Tecnicatura Superior en Gestión Integrada de la Calidad",
        "total_materias": 29,
    },
}

EXCEL_EPOCH = dt.date(1899, 12, 30)  # Compensa el bug bisiesto 1900 de Excel

CONDICION_MAP = {
    "promocionada": "Promocionada",
    "promocionado": "Promocionada",
    "prom": "Promocionada",
    "final": "Final",
    "aprobada": "Final",
    "aprobado": "Final",
    "libre": "Libre",
    "equivalencia": "Equivalencia",
    "equiv": "Equivalencia",
    "equiv.": "Equivalencia",
    "cursada": "Cursada",
    "regular": "Cursada",
    "desaprobada": "Desaprobada",
    "desaprobado": "Desaprobada",
    "aplazada": "Desaprobada",
    "aplazado": "Desaprobada",
    "ausente": "Ausente",
    "aus": "Ausente",
    "aus.": "Ausente",
}


@dataclass
class ErrorRow:
    hoja: str
    fila: int
    columna: str
    tipo: str
    materia_numero: Optional[int]
    detalle: str
    valor_crudo: str


@dataclass
class EstudianteRecord:
    dni: str
    apellido_nombre: str


@dataclass
class InscripcionRecord:
    dni: str
    plan_codigo: str
    cohorte: Optional[int]


@dataclass
class CalificacionRecord:
    dni: str
    plan_codigo: str
    materia_numero: int
    instancia: str
    condicion: str
    nota: Optional[int]
    ausente: bool
    fecha: str
    origen_hoja: str
    origen_fila: int


def _col_letters_to_index(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - 64)
    return idx


def _index_to_col_letters(idx: int) -> str:
    chars: List[str] = []
    n = idx
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(65 + rem))
    return "".join(reversed(chars))


def _load_xlsx_bytes(input_path: Path) -> bytes:
    if not input_path.exists():
        raise FileNotFoundError(f"No se encontró el archivo de entrada: {input_path}")

    suffix = input_path.suffix.lower()
    if suffix == ".xlsx":
        return input_path.read_bytes()

    if suffix == ".zip":
        with zipfile.ZipFile(input_path, "r") as zf:
            candidates = [n for n in zf.namelist() if n.lower().endswith(".xlsx") and not n.startswith("__MACOSX")]
            if not candidates:
                raise ValueError("El archivo .zip no contiene ningún archivo .xlsx.")
            preferred = [n for n in candidates if "libro de notas" in n.lower()]
            chosen = preferred[0] if preferred else candidates[0]
            return zf.read(chosen)

    raise ValueError(f"Formato no soportado ({suffix}). Use .xlsx o .zip.")


def _parse_shared_strings(zf: zipfile.ZipFile) -> List[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    values: List[str] = []
    for si in root.findall("m:si", NS):
        parts = [t.text or "" for t in si.findall(".//m:t", NS)]
        values.append("".join(parts))
    return values


def _resolve_target(target: str) -> str:
    t = target.lstrip("/")
    if not t.startswith("xl/"):
        t = "xl/" + t
    return t


def parse_xlsx_sheets(xlsx_bytes: bytes) -> Dict[str, Dict[int, Dict[int, str]]]:
    """Devuelve {nombre_hoja: {fila_1idx: {col_1idx: valor_str}}}."""
    sheets: Dict[str, Dict[int, Dict[int, str]]] = {}
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes), "r") as zf:
        shared_strings = _parse_shared_strings(zf)
        wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
        rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {el.attrib["Id"]: el.attrib["Target"] for el in rels_root if "Id" in el.attrib and "Target" in el.attrib}

        for sheet_el in wb_root.findall(".//m:sheet", NS):
            name = (sheet_el.attrib.get("name") or "").strip()
            rid = sheet_el.attrib.get(f"{{{NS_REL}}}id")
            if not rid or rid not in rel_map:
                continue
            target = _resolve_target(rel_map[rid])
            if target not in zf.namelist():
                continue

            rows_map: Dict[int, Dict[int, str]] = {}
            s_root = ET.fromstring(zf.read(target))
            for row_el in s_root.findall(".//m:sheetData/m:row", NS):
                rnum_raw = row_el.attrib.get("r")
                if not rnum_raw or not rnum_raw.isdigit():
                    continue
                rnum = int(rnum_raw)
                cells: Dict[int, str] = {}
                for c_el in row_el.findall("m:c", NS):
                    ref = c_el.attrib.get("r", "")
                    if not ref:
                        continue
                    cidx = _col_letters_to_index(ref)
                    ctype = c_el.attrib.get("t", "")
                    val = ""
                    if ctype == "inlineStr":
                        val = "".join((t.text or "") for t in c_el.findall(".//m:is//m:t", NS))
                    elif ctype == "s":
                        v_el = c_el.find("m:v", NS)
                        if v_el is not None and v_el.text and v_el.text.strip().isdigit():
                            si = int(v_el.text.strip())
                            if 0 <= si < len(shared_strings):
                                val = shared_strings[si]
                    else:
                        v_el = c_el.find("m:v", NS)
                        if v_el is not None and v_el.text is not None:
                            val = v_el.text
                    val = val.strip()
                    if val:
                        cells[cidx] = val
                if cells:
                    rows_map[rnum] = cells
            sheets[name] = rows_map
    return sheets


def normalize_dni(raw: str) -> Optional[str]:
    digits = re.sub(r"\D", "", raw or "")
    if 7 <= len(digits) <= 8:
        return digits
    return None


def normalize_name(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", (raw or "").replace(",,", ",")).strip(" ,;")
    return cleaned


def parse_cohorte(raw: str) -> Optional[int]:
    if not raw:
        return None
    m = re.search(r"(\d{4})", raw)
    if not m:
        return None
    year = int(m.group(1))
    max_year = dt.date.today().year + 1
    if 1995 <= year <= max_year:
        return year
    return None


def parse_fecha(raw: str) -> Tuple[Optional[str], Optional[str]]:
    """
    Convierte una fecha Excel o texto a ISO YYYY-MM-DD.
    Retorna (fecha_iso, motivo_error).
    """
    txt = (raw or "").strip()
    if not txt:
        return None, None

    max_year = dt.date.today().year + 1
    min_year = 1995

    # Serial numérico de Excel (ej. 45321 o 45321.0)
    if re.fullmatch(r"\d+(\.\d+)?", txt):
        num = float(txt)
        if 30000 <= num <= 65000:
            fecha = EXCEL_EPOCH + dt.timedelta(days=int(round(num)))
            if min_year <= fecha.year <= max_year:
                return fecha.isoformat(), None
            return None, f"Fecha serial fuera de rango ({fecha.isoformat()})"
        return None, f"Número inválido en columna de fecha: {txt}"

    # YYYY-MM-DD
    m_iso = re.fullmatch(r"(\d{4})[-/](\d{1,2})[-/](\d{1,2})", txt)
    if m_iso:
        y, mo, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        if not (min_year <= y <= max_year):
            return None, f"Año fuera de rango ({y})"
        try:
            return dt.date(y, mo, d).isoformat(), None
        except ValueError:
            return None, f"Fecha calendario imposible ({txt})"

    # DD/MM/YYYY o DD-MM-YYYY
    m_lat = re.fullmatch(r"(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})", txt)
    if m_lat:
        d, mo, y = int(m_lat.group(1)), int(m_lat.group(2)), int(m_lat.group(3))
        if y < 100:
            y += 2000 if y < 70 else 1900
        if not (min_year <= y <= max_year):
            return None, f"Año fuera de rango ({y})"
        try:
            return dt.date(y, mo, d).isoformat(), None
        except ValueError:
            return None, f"Fecha calendario imposible ({txt})"

    return None, f"Formato de fecha no reconocido: {txt}"


def parse_condicion(raw: str) -> Tuple[Optional[str], Optional[str]]:
    txt = (raw or "").strip()
    if not txt:
        return None, None
    key = re.sub(r"\s+", " ", txt.lower())
    if key in CONDICION_MAP:
        return CONDICION_MAP[key], None
    if key in {"-", "—", "s/d", "n/a"}:
        return None, f"Valor placeholder en condición: {txt}"
    return None, f"Condición desconocida: {txt}"


def parse_nota(raw: str) -> Tuple[Optional[int], bool, Optional[str]]:
    """
    Parsea nota entera RAM. Retorna (nota, es_ausente_marcador, error).
    """
    txt = (raw or "").strip()
    if not txt:
        return None, False, None

    low = txt.lower()
    if low in {"aus", "aus.", "ausente"}:
        return None, True, None
    if low in {"-", "—", "n/a", "s/n"}:
        return None, False, f"Valor no numérico en nota: {txt}"

    # Entero exacto o decimal .0 de Excel
    if re.fullmatch(r"\d+(\.0+)?", txt):
        val = int(float(txt))
        if 1 <= val <= 10:
            return val, False, None
        return None, False, f"Nota fuera del rango 1..10: {val}"

    return None, False, f"Nota corrupta o no entera: {txt}"


def _instancia_para_condicion(condicion: str) -> str:
    if condicion in {"Promocionada", "Cursada"}:
        return "CURSADA"
    if condicion == "Libre":
        return "LIBRE"
    if condicion == "Equivalencia":
        return "EQUIVALENCIA"
    return "FINAL"


def validate_ram(condicion: str, nota: Optional[int], ausente: bool) -> Optional[str]:
    if condicion == "Promocionada":
        if ausente or nota is None or not (7 <= nota <= 10):
            return "Promocionada requiere nota entera 7..10 y ausente=false"
    elif condicion in {"Final", "Libre"}:
        if ausente or nota is None or not (4 <= nota <= 10):
            return f"{condicion} requiere nota entera 4..10 y ausente=false"
    elif condicion in {"Equivalencia", "Cursada"}:
        if ausente:
            return f"{condicion} no puede ser Ausente"
        if nota is not None and not (4 <= nota <= 10):
            return f"{condicion} con nota exige entero 4..10"
    elif condicion == "Desaprobada":
        if ausente:
            return "Desaprobada no puede ser Ausente"
        if nota is not None and not (1 <= nota <= 3):
            return "Desaprobada solo admite nota 1..3 o vacío"
    elif condicion == "Ausente":
        if not ausente or nota is not None:
            return "Ausente requiere nota vacía y ausente=true"
    return None


def _extract_subject_columns(rows_map: Dict[int, Dict[int, str]], total_expected: int) -> List[Tuple[int, int, str]]:
    """
    Detecta tripletas (col_condicion, materia_numero, materia_nombre) desde filas 4 y 5.
    """
    row_names = rows_map.get(4, {})
    row_nums = rows_map.get(5, {})
    subjects: List[Tuple[int, int, str]] = []

    cols_with_num = sorted(c for c in row_nums.keys() if c >= 4)
    for col in cols_with_num:
        raw_num = row_nums.get(col, "")
        m = re.fullmatch(r"(\d+)(\.0+)?", raw_num)
        if not m:
            continue
        num = int(m.group(1))
        name = row_names.get(col, f"UC {num}").strip()
        if num <= total_expected or num > 0:
            subjects.append((col, num, name))

    return subjects


def validate_and_transform(
    sheets: Dict[str, Dict[int, Dict[int, str]]],
) -> Tuple[List[EstudianteRecord], List[InscripcionRecord], List[CalificacionRecord], List[ErrorRow], Dict[str, object]]:
    estudiantes: Dict[str, EstudianteRecord] = {}
    inscripciones: Dict[Tuple[str, str], InscripcionRecord] = {}
    calificaciones: List[CalificacionRecord] = []
    errores: List[ErrorRow] = []

    # Control de duplicados intra-carrera: {(plan_codigo, dni): {materia_num: (cond, nota, fecha)}}
    vistos_carrera: Dict[Tuple[str, str], int] = {}
    notas_vistas: Dict[Tuple[str, str, int], Tuple[str, Optional[int], str]] = {}
    carreras_por_dni: Dict[str, Set[str]] = {}
    hojas_procesadas: List[str] = []

    for plan_codigo, meta in PLANES_OFICIALES.items():
        rows_map = sheets.get(plan_codigo)
        if rows_map is None:
            continue
        hojas_procesadas.append(plan_codigo)
        total_esperado = int(meta["total_materias"])  # type: ignore[arg-type]
        subjects = _extract_subject_columns(rows_map, total_esperado)

        if len(subjects) != total_esperado:
            errores.append(
                ErrorRow(
                    hoja=plan_codigo,
                    fila=5,
                    columna="D",
                    tipo="PLAN_MATERIAS_DISCREPANCIA",
                    materia_numero=None,
                    detalle=f"Se detectaron {len(subjects)} materias en cabecera; el plan oficial tiene {total_esperado}.",
                    valor_crudo=str(len(subjects)),
                )
            )

        for rnum in sorted(rows_map.keys()):
            if rnum < 8:
                continue
            row = rows_map[rnum]
            raw_cohorte = row.get(1, "")
            raw_nombre = row.get(2, "")
            raw_dni = row.get(3, "")

            has_any_grade = any(row.get(col + offset, "").strip() for col, _, _ in subjects for offset in (0, 1, 2))
            if not raw_cohorte and not raw_nombre and not raw_dni and not has_any_grade:
                continue

            dni = normalize_dni(raw_dni)
            nombre = normalize_name(raw_nombre)
            cohorte = parse_cohorte(raw_cohorte)

            if not dni or not nombre:
                if has_any_grade or raw_cohorte or raw_nombre or raw_dni:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna="C" if not dni else "B",
                            tipo="FILA_HUERFANA_O_DNI_INVALIDO",
                            materia_numero=None,
                            detalle="Fila sin DNI válido o sin nombre completo.",
                            valor_crudo=f"len_dni={len(re.sub(r'\\D', '', raw_dni))}",
                        )
                    )
                continue

            if dni not in estudiantes:
                estudiantes[dni] = EstudianteRecord(dni=dni, apellido_nombre=nombre)

            carreras_por_dni.setdefault(dni, set()).add(plan_codigo)

            dup_key = (plan_codigo, dni)
            if dup_key in vistos_carrera:
                errores.append(
                    ErrorRow(
                        hoja=plan_codigo,
                        fila=rnum,
                        columna="C",
                        tipo="DUPLICADO_INTRA_CARRERA",
                        materia_numero=None,
                        detalle=f"Mismo DNI repetido en la misma carrera (fila previa {vistos_carrera[dup_key]}). Se fusiona por DNI.",
                        valor_crudo="DUPLICADO",
                    )
                )
            else:
                vistos_carrera[dup_key] = rnum
                inscripciones[dup_key] = InscripcionRecord(dni=dni, plan_codigo=plan_codigo, cohorte=cohorte)

            if raw_cohorte and cohorte is None:
                errores.append(
                    ErrorRow(
                        hoja=plan_codigo,
                        fila=rnum,
                        columna="A",
                        tipo="COHORTE_INVALIDA",
                        materia_numero=None,
                        detalle="Cohorte fuera de rango o no reconocida.",
                        valor_crudo=raw_cohorte[:40],
                    )
                )

            for col, mnum, _mname in subjects:
                raw_cond = row.get(col, "")
                raw_fecha = row.get(col + 1, "")
                raw_nota = row.get(col + 2, "")

                if not raw_cond and not raw_fecha and not raw_nota:
                    continue

                cond, err_cond = parse_condicion(raw_cond)
                fecha_iso, err_fecha = parse_fecha(raw_fecha)
                nota, nota_es_aus, err_nota = parse_nota(raw_nota)

                if err_cond:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna=_index_to_col_letters(col),
                            tipo="CONDICION_INVALIDA",
                            materia_numero=mnum,
                            detalle=err_cond,
                            valor_crudo=raw_cond[:40],
                        )
                    )
                if err_fecha:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna=_index_to_col_letters(col + 1),
                            tipo="FECHA_INVALIDA",
                            materia_numero=mnum,
                            detalle=err_fecha,
                            valor_crudo=raw_fecha[:40],
                        )
                    )
                if err_nota:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna=_index_to_col_letters(col + 2),
                            tipo="NOTA_INVALIDA",
                            materia_numero=mnum,
                            detalle=err_nota,
                            valor_crudo=raw_nota[:40],
                        )
                    )

                if err_cond or err_fecha or err_nota:
                    continue

                if nota_es_aus and cond is None:
                    cond = "Ausente"
                ausente = (cond == "Ausente") or nota_es_aus

                if cond is None:
                    if nota is not None:
                        errores.append(
                            ErrorRow(
                                hoja=plan_codigo,
                                fila=rnum,
                                columna=_index_to_col_letters(col),
                                tipo="CONDICION_FALTANTE",
                                materia_numero=mnum,
                                detalle="Hay nota registrada pero falta la condición.",
                                valor_crudo=raw_nota[:40],
                            )
                        )
                    continue

                ram_error = validate_ram(cond, nota, ausente)
                if ram_error:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna=_index_to_col_letters(col),
                            tipo="INCONSISTENCIA_RAM",
                            materia_numero=mnum,
                            detalle=ram_error,
                            valor_crudo=f"{raw_cond} | {raw_nota}"[:50],
                        )
                    )
                    continue

                fecha_final = fecha_iso or f"{cohorte or dt.date.today().year}-01-01"
                seen_key = (plan_codigo, dni, mnum)
                firma = (cond, nota, fecha_final)
                if seen_key in notas_vistas and notas_vistas[seen_key] != firma:
                    errores.append(
                        ErrorRow(
                            hoja=plan_codigo,
                            fila=rnum,
                            columna=_index_to_col_letters(col),
                            tipo="CONFLICTO_DUPLICADO_NOTA",
                            materia_numero=mnum,
                            detalle="Fila duplicada con calificación divergente para la misma materia.",
                            valor_crudo=f"{cond}:{nota}"[:40],
                        )
                    )
                    continue
                notas_vistas[seen_key] = firma

                calificaciones.append(
                    CalificacionRecord(
                        dni=dni,
                        plan_codigo=plan_codigo,
                        materia_numero=mnum,
                        instancia=_instancia_para_condicion(cond),
                        condicion=cond,
                        nota=nota,
                        ausente=ausente,
                        fecha=fecha_final,
                        origen_hoja=plan_codigo,
                        origen_fila=rnum,
                    )
                )

    multi_carrera_count = sum(1 for planes in carreras_por_dni.values() if len(planes) > 1)
    resumen_tipos: Dict[str, int] = {}
    for err in errores:
        resumen_tipos[err.tipo] = resumen_tipos.get(err.tipo, 0) + 1

    resumen: Dict[str, object] = {
        "hojas_procesadas": hojas_procesadas,
        "estudiantes_unicos": len(estudiantes),
        "inscripciones_carrera": len(inscripciones),
        "estudiantes_multi_carrera": multi_carrera_count,
        "calificaciones_validas": len(calificaciones),
        "total_errores": len(errores),
        "errores_por_tipo": resumen_tipos,
    }
    return list(estudiantes.values()), list(inscripciones.values()), calificaciones, errores, resumen


def _sql_str(val: Optional[str]) -> str:
    if val is None:
        return "NULL"
    return "'" + val.replace("'", "''") + "'"


def generate_sql(
    estudiantes: Sequence[EstudianteRecord],
    inscripciones: Sequence[InscripcionRecord],
    calificaciones: Sequence[CalificacionRecord],
) -> str:
    lines: List[str] = [
        "-- SQL idempotente generado por scripts/import_excel.py (SIGA 820)",
        f"-- Fecha generación UTC: {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}",
        "BEGIN TRANSACTION;",
        "",
    ]

    for est in estudiantes:
        lines.append(
            "INSERT OR IGNORE INTO estudiantes (dni, apellido_nombre) VALUES "
            f"({_sql_str(est.dni)}, {_sql_str(est.apellido_nombre)});"
        )

    lines.append("")
    for ins in inscripciones:
        cohorte_sql = str(ins.cohorte) if ins.cohorte is not None else "NULL"
        lines.append(
            "INSERT OR IGNORE INTO inscripciones_carrera (estudiante_dni, plan_codigo, cohorte) VALUES "
            f"({_sql_str(ins.dni)}, {_sql_str(ins.plan_codigo)}, {cohorte_sql});"
        )

    lines.append("")
    for cal in calificaciones:
        nota_sql = str(cal.nota) if cal.nota is not None else "NULL"
        aus_sql = "1" if cal.ausente else "0"
        obs = f"ETL Excel {cal.origen_hoja} fila {cal.origen_fila}"
        lines.append(
            "INSERT INTO calificaciones "
            "(estudiante_dni, plan_codigo, materia_numero, instancia, condicion, nota, ausente, fecha, observaciones) "
            f"SELECT {_sql_str(cal.dni)}, {_sql_str(cal.plan_codigo)}, {cal.materia_numero}, "
            f"{_sql_str(cal.instancia)}, {_sql_str(cal.condicion)}, {nota_sql}, {aus_sql}, "
            f"{_sql_str(cal.fecha)}, {_sql_str(obs)} "
            "WHERE NOT EXISTS ("
            "SELECT 1 FROM calificaciones "
            f"WHERE estudiante_dni = {_sql_str(cal.dni)} "
            f"AND plan_codigo = {_sql_str(cal.plan_codigo)} "
            f"AND materia_numero = {cal.materia_numero} "
            f"AND condicion = {_sql_str(cal.condicion)} "
            f"AND fecha = {_sql_str(cal.fecha)} "
            f"AND COALESCE(nota, -1) = {cal.nota if cal.nota is not None else -1}"
            ");"
        )

    lines.extend(["", "COMMIT;", ""])
    return "\n".join(lines)


def write_error_csv(errores: Sequence[ErrorRow], csv_path: Path) -> None:
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(
            fh,
            fieldnames=["hoja", "fila", "columna", "tipo", "materia_numero", "detalle", "valor_crudo"],
        )
        writer.writeheader()
        for err in errores:
            writer.writerow(asdict(err))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="ETL stdlib de LIBRO DE NOTAS ISET 820.xlsx hacia SIGA 820."
    )
    parser.add_argument("--input", required=True, help="Ruta a .xlsx o .zip que contenga el libro de notas.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="Valida y exporta reporte-errores.csv sin generar SQL.")
    mode.add_argument("--apply", action="store_true", help="Valida y genera reporte-errores.csv + SQL idempotente.")
    parser.add_argument(
        "--out-dir",
        default=".data/etl",
        help="Directorio de salida para reporte-errores.csv, resumen.json y SQL (por defecto: .data/etl).",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    input_path = Path(args.input)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    xlsx_bytes = _load_xlsx_bytes(input_path)
    sheets = parse_xlsx_sheets(xlsx_bytes)
    estudiantes, inscripciones, calificaciones, errores, resumen = validate_and_transform(sheets)

    csv_path = out_dir / "reporte-errores.csv"
    resumen_path = out_dir / "resumen.json"
    write_error_csv(errores, csv_path)
    resumen_path.write_text(json.dumps(resumen, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.apply:
        sql_path = out_dir / "import_siga820.sql"
        sql_text = generate_sql(estudiantes, inscripciones, calificaciones)
        sql_path.write_text(sql_text, encoding="utf-8")
        print(f"[APPLY] SQL idempotente escrito en: {sql_path}")
    else:
        print("[DRY-RUN] Validación completada (no se generó archivo SQL).")

    print(
        f"Resumen: hojas={len(resumen['hojas_procesadas'])}, "  # type: ignore[arg-type]
        f"estudiantes={resumen['estudiantes_unicos']}, "
        f"inscripciones={resumen['inscripciones_carrera']}, "
        f"multi_carrera={resumen['estudiantes_multi_carrera']}, "
        f"calificaciones_validas={resumen['calificaciones_validas']}, "
        f"errores={resumen['total_errores']}."
    )
    print(f"Reporte de errores: {csv_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
