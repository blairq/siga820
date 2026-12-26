#!/usr/bin/env python3
"""
Auditor de privacidad y prevención de filtraciones de PII para SIGA 820.
Solo biblioteca estándar de Python 3.

Verifica:
  1. Ningún archivo rastreado/público posee extensiones o rutas prohibidas
     (.zip, .xlsx, .xls, data/, seed-data, reporte-errores, .env, .dev.vars,
      .sqlite, .venv/, backups/).
  2. Si existe docs/*.zip localmente, extrae los DNIs reales en memoria (sin
     imprimirlos jamás) y verifica que ninguno aparezca en archivos rastreados
     o candidatos públicos.

Salida: exit 0 si está limpio, exit 1 si se detectan violaciones.
"""

from __future__ import annotations

import argparse
import io
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Iterable, List, Optional, Sequence, Set, Tuple

FORBIDDEN_EXTENSIONS = {".zip", ".xlsx", ".xls", ".sqlite", ".sqlite3", ".db"}
FORBIDDEN_DIR_PREFIXES = ("data/", ".venv/", "backups/")
FORBIDDEN_NAME_SUBSTRINGS = ("seed-data", "reporte-errores")
ALLOWED_ENV_EXAMPLES = {".env.example", ".dev.vars.example"}

SKIP_WALK_DIRS = {".git", "node_modules", ".venv", "dist", ".data", "backups", "__pycache__", "docs"}
SKIP_SCAN_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".pdf", ".woff", ".woff2", ".ttf", ".zip", ".xlsx", ".xls", ".gz"}

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"m": NS_MAIN, "r": NS_REL}

CAREER_SHEETS = {
    "Confección2020",
    "GestiónAdministrativa2019",
    "Logística2023",
    "Multimedios2022",
    "Calidad2017",
}


def list_candidate_files(root: Path) -> List[str]:
    """Usa `git ls-files` si el repo git tiene archivos; si no, recorre el workspace."""
    try:
        proc = subprocess.run(
            ["git", "ls-files"],
            cwd=str(root),
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    except OSError:
        pass

    results: List[str] = []
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = Path(dirpath).relative_to(root).as_posix()
        dirnames[:] = [
            d for d in dirnames
            if d not in SKIP_WALK_DIRS and not (rel_dir == "." and d == "data")
        ]
        for fname in filenames:
            rel = (Path(dirpath) / fname).relative_to(root).as_posix()
            results.append(rel)
    return sorted(results)


def check_forbidden_paths(rel_paths: Iterable[str]) -> List[str]:
    violations: List[str] = []
    for rel in rel_paths:
        norm = rel.replace("\\", "/")
        while norm.startswith("./"):
            norm = norm[2:]
        base = Path(norm).name
        lower_norm = norm.lower()
        suffix = Path(norm).suffix.lower()

        if suffix in FORBIDDEN_EXTENSIONS:
            violations.append(f"Extensión prohibida ({suffix}): {norm}")
            continue

        if any(lower_norm.startswith(prefix) or f"/{prefix}" in lower_norm for prefix in FORBIDDEN_DIR_PREFIXES):
            violations.append(f"Ruta prohibida: {norm}")
            continue

        if any(sub in lower_norm for sub in FORBIDDEN_NAME_SUBSTRINGS):
            violations.append(f"Nombre de archivo prohibido: {norm}")
            continue

        if base not in ALLOWED_ENV_EXAMPLES:
            if base == ".env" or base.startswith(".env."):
                violations.append(f"Archivo de entorno prohibido: {norm}")
                continue
            if base == ".dev.vars" or base.startswith(".dev.vars."):
                violations.append(f"Archivo de secretos prohibido: {norm}")
                continue

    return violations


def extract_real_dnis_from_zips(root: Path) -> Set[str]:
    """
    Lee en memoria docs/*.zip -> *.xlsx -> columna C de las hojas de carrera
    y devuelve el conjunto de DNIs reales (solo 7-8 dígitos). NUNCA imprime valores.
    """
    docs_dir = root / "docs"
    if not docs_dir.exists():
        return set()

    dnis: Set[str] = set()
    for zip_path in sorted(docs_dir.glob("*.zip")):
        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                xlsx_names = [n for n in zf.namelist() if n.lower().endswith(".xlsx") and not n.startswith("__MACOSX")]
                for xname in xlsx_names:
                    _extract_dnis_from_xlsx_bytes(zf.read(xname), dnis)
        except (zipfile.BadZipFile, OSError, ET.ParseError):
            continue
    return dnis


def _extract_dnis_from_xlsx_bytes(xlsx_bytes: bytes, out_dnis: Set[str]) -> None:
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes), "r") as xz:
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in xz.namelist():
            ss_root = ET.fromstring(xz.read("xl/sharedStrings.xml"))
            for si in ss_root.findall("m:si", NS):
                shared_strings.append("".join((t.text or "") for t in si.findall(".//m:t", NS)))

        wb_root = ET.fromstring(xz.read("xl/workbook.xml"))
        rels_root = ET.fromstring(xz.read("xl/_rels/workbook.xml.rels"))
        rel_map = {el.attrib["Id"]: el.attrib["Target"] for el in rels_root if "Id" in el.attrib and "Target" in el.attrib}

        for sheet_el in wb_root.findall(".//m:sheet", NS):
            name = (sheet_el.attrib.get("name") or "").strip()
            if name not in CAREER_SHEETS:
                continue
            rid = sheet_el.attrib.get(f"{{{NS_REL}}}id")
            if not rid or rid not in rel_map:
                continue
            target = rel_map[rid].lstrip("/")
            if not target.startswith("xl/"):
                target = "xl/" + target
            if target not in xz.namelist():
                continue

            s_root = ET.fromstring(xz.read(target))
            for row_el in s_root.findall(".//m:sheetData/m:row", NS):
                rnum_raw = row_el.attrib.get("r", "")
                if not rnum_raw.isdigit() or int(rnum_raw) < 8:
                    continue
                for c_el in row_el.findall("m:c", NS):
                    ref = c_el.attrib.get("r", "")
                    if not ref.startswith("C") or (len(ref) > 1 and ref[1].isalpha()):
                        continue
                    ctype = c_el.attrib.get("t", "")
                    raw_val = ""
                    if ctype == "s":
                        v_el = c_el.find("m:v", NS)
                        if v_el is not None and v_el.text and v_el.text.strip().isdigit():
                            idx = int(v_el.text.strip())
                            if 0 <= idx < len(shared_strings):
                                raw_val = shared_strings[idx]
                    elif ctype == "inlineStr":
                        raw_val = "".join((t.text or "") for t in c_el.findall(".//m:is//m:t", NS))
                    else:
                        v_el = c_el.find("m:v", NS)
                        if v_el is not None and v_el.text:
                            raw_val = v_el.text

                    # Remover separadores decimales/miles
                    if re.fullmatch(r"\d+\.0+", raw_val.strip()):
                        raw_val = raw_val.strip().split(".")[0]
                    digits = re.sub(r"\D", "", raw_val)
                    if 7 <= len(digits) <= 8:
                        out_dnis.add(digits)


def scan_files_for_dnis(root: Path, rel_paths: Iterable[str], real_dnis: Set[str]) -> List[str]:
    """Busca DNIs reales en archivos de texto sin imprimir nunca el DNI encontrado."""
    if not real_dnis:
        return []

    violations: List[str] = []
    # Regex para capturar candidatos numéricos con o sin puntos/comas
    token_re = re.compile(r"\b\d{1,2}[.,]?\d{3}[.,]?\d{3}\b|\b\d{7,8}\b")

    for rel in rel_paths:
        path = root / rel
        if not path.is_file():
            continue
        if path.suffix.lower() in SKIP_SCAN_EXTS:
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue

        for lineno, line in enumerate(content.splitlines(), start=1):
            for m in token_re.finditer(line):
                digits = re.sub(r"\D", "", m.group(0))
                if digits in real_dnis:
                    violations.append(f"Coincidencia de DNI real detectada en {rel}:{lineno} (valor oculto)")
                    break
    return violations


def run_check(root: Path, explicit_dnis: Optional[Set[str]] = None) -> Tuple[bool, List[str]]:
    candidates = list_candidate_files(root)
    violations: List[str] = []
    violations.extend(check_forbidden_paths(candidates))

    dnis = explicit_dnis if explicit_dnis is not None else extract_real_dnis_from_zips(root)
    violations.extend(scan_files_for_dnis(root, candidates, dnis))
    return (len(violations) == 0), violations


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Verifica ausencia de archivos prohibidos y PII real (DNIs).")
    parser.add_argument("--root", default=".", help="Directorio raíz del repositorio (por defecto: .).")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    root = Path(args.root).resolve()

    clean, violations = run_check(root)
    if clean:
        print("OK: No se detectaron archivos prohibidos ni filtraciones de PII.")
        return 0

    print(f"ERROR: Se detectaron {len(violations)} violación(es) de privacidad/higiene:")
    for v in violations:
        print(f"  - {v}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
