import csv
import io
import json
import sqlite3
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import backup_drive  # noqa: E402
import check_pii  # noqa: E402
import import_excel  # noqa: E402


def _col_letter(idx: int) -> str:
    out = []
    n = idx
    while n > 0:
        n, rem = divmod(n - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def build_synthetic_xlsx(sheets_data: dict[str, dict[int, dict[int, str]]]) -> bytes:
    """Construye un .xlsx mínimo válido 100% en memoria usando inlineStr."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        sheet_names = list(sheets_data.keys())
        wb_sheets_xml = "".join(
            f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>'
            for i, name in enumerate(sheet_names, start=1)
        )
        zf.writestr(
            "xl/workbook.xml",
            f'<?xml version="1.0" encoding="UTF-8"?>'
            f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            f'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f"<sheets>{wb_sheets_xml}</sheets></workbook>",
        )
        rels_xml = "".join(
            f'<Relationship Id="rId{i}" '
            f'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
            f'Target="worksheets/sheet{i}.xml"/>'
            for i in range(1, len(sheet_names) + 1)
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            f'<?xml version="1.0" encoding="UTF-8"?>'
            f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f"{rels_xml}</Relationships>",
        )
        for i, name in enumerate(sheet_names, start=1):
            rows_xml_parts = []
            for rnum in sorted(sheets_data[name].keys()):
                cells_parts = []
                for cidx in sorted(sheets_data[name][rnum].keys()):
                    val = escape(str(sheets_data[name][rnum][cidx]))
                    ref = f"{_col_letter(cidx)}{rnum}"
                    cells_parts.append(
                        f'<c r="{ref}" t="inlineStr"><is><t>{val}</t></is></c>'
                    )
                rows_xml_parts.append(f'<row r="{rnum}">{"".join(cells_parts)}</row>')
            zf.writestr(
                f"xl/worksheets/sheet{i}.xml",
                f'<?xml version="1.0" encoding="UTF-8"?>'
                f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f'<sheetData>{"".join(rows_xml_parts)}</sheetData></worksheet>',
            )
    return buf.getvalue()


class TestImportExcel(unittest.TestCase):
    def _sample_workbook(self) -> bytes:
        # Hoja Multimedios2022 con 20 materias y filas válidas + inválidas
        mm_rows: dict[int, dict[int, str]] = {
            4: {},
            5: {},
            7: {1: "Cohorte", 2: "Apellido y Nombres", 3: "DNI"},
        }
        for m in range(1, 21):
            col = 4 + (m - 1) * 3
            mm_rows[4][col] = f"Materia {m}"
            mm_rows[5][col] = str(m)

        # Fila válida (estudiante multi-carrera)
        mm_rows[8] = {
            1: "2024",
            2: "Gómez, Lucía",
            3: "99,000,111",
            4: "Promocionada",
            5: "20/11/2024",
            6: "9",
            7: "Final",
            8: "45680",  # serial Excel ~2025-01-23
            9: "7",
        }
        # Fila con fecha imposible + nota corrupta + inconsistencia RAM
        mm_rows[9] = {
            1: "2024",
            2: "López, Juan",
            3: "99000222",
            4: "Final",
            5: "360/11/2026",
            6: "8",
            7: "Promocionada",
            8: "15/11/2024",
            9: "5",  # Promocionada con nota 5 -> error RAM
            10: "Final",
            11: "15/11/2024",
            12: "8/",  # Nota corrupta
        }
        # Fila huérfana sin DNI ni nombre
        mm_rows[10] = {1: "2026", 4: "Desaprobada", 6: "2"}
        # Fila duplicada intra-carrera con nota divergente en UC 1
        mm_rows[11] = {
            1: "2024",
            2: "Gómez, Lucía",
            3: "99000111",
            4: "Final",
            5: "20/11/2024",
            6: "6",
        }

        # Hoja Logística2023 con mismo estudiante multi-carrera (99000111)
        log_rows: dict[int, dict[int, str]] = {2: {1: "flores"}, 4: {}, 5: {}, 7: {}}
        for m in range(1, 25):
            col = 4 + (m - 1) * 3
            log_rows[4][col] = f"Logística UC {m}"
            log_rows[5][col] = str(m)
        log_rows[8] = {
            1: "2025",
            2: "Gómez, Lucía",
            3: "99000111",
            4: "Equivalencia",
            5: "10/03/2025",
            6: "",
        }
        return build_synthetic_xlsx({"Multimedios2022": mm_rows, "Logística2023": log_rows})

    def test_dry_run_and_apply(self) -> None:
        xlsx_bytes = self._sample_workbook()
        with tempfile.TemporaryDirectory() as tmp:
            in_path = Path(tmp) / "libro.xlsx"
            out_dry = Path(tmp) / "dry"
            out_apply = Path(tmp) / "apply"
            in_path.write_bytes(xlsx_bytes)

            # DRY-RUN
            rc = import_excel.main(["--input", str(in_path), "--dry-run", "--out-dir", str(out_dry)])
            self.assertEqual(rc, 0)
            self.assertTrue((out_dry / "reporte-errores.csv").exists())
            self.assertFalse((out_dry / "import_siga820.sql").exists())

            resumen = json.loads((out_dry / "resumen.json").read_text(encoding="utf-8"))
            self.assertEqual(resumen["estudiantes_unicos"], 2)
            self.assertEqual(resumen["estudiantes_multi_carrera"], 1)
            self.assertEqual(resumen["inscripciones_carrera"], 3)
            self.assertEqual(resumen["calificaciones_validas"], 3)

            with (out_dry / "reporte-errores.csv").open(encoding="utf-8") as fh:
                tipos = {row["tipo"] for row in csv.DictReader(fh)}
            self.assertIn("FECHA_INVALIDA", tipos)
            self.assertIn("INCONSISTENCIA_RAM", tipos)
            self.assertIn("NOTA_INVALIDA", tipos)
            self.assertIn("FILA_HUERFANA_O_DNI_INVALIDO", tipos)
            self.assertIn("DUPLICADO_INTRA_CARRERA", tipos)
            self.assertIn("CONFLICTO_DUPLICADO_NOTA", tipos)

            # APPLY genera SQL idempotente ejecutable en SQLite
            rc2 = import_excel.main(["--input", str(in_path), "--apply", "--out-dir", str(out_apply)])
            self.assertEqual(rc2, 0)
            sql_path = out_apply / "import_siga820.sql"
            self.assertTrue(sql_path.exists())
            sql_text = sql_path.read_text(encoding="utf-8")
            self.assertNotIn("flores", sql_text.lower())

            conn = sqlite3.connect(":memory:")
            conn.executescript(
                """
                CREATE TABLE estudiantes (dni TEXT PRIMARY KEY, apellido_nombre TEXT NOT NULL);
                CREATE TABLE inscripciones_carrera (
                  estudiante_dni TEXT NOT NULL, plan_codigo TEXT NOT NULL, cohorte INTEGER,
                  PRIMARY KEY (estudiante_dni, plan_codigo)
                );
                CREATE TABLE calificaciones (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  estudiante_dni TEXT NOT NULL, plan_codigo TEXT NOT NULL,
                  materia_numero INTEGER NOT NULL, instancia TEXT NOT NULL,
                  condicion TEXT NOT NULL, nota INTEGER, ausente INTEGER NOT NULL,
                  fecha TEXT NOT NULL, observaciones TEXT
                );
                """
            )
            # Ejecutar dos veces para verificar idempotencia
            conn.executescript(sql_text)
            conn.executescript(sql_text)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM estudiantes").fetchone()[0], 2)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM inscripciones_carrera").fetchone()[0], 3)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM calificaciones").fetchone()[0], 3)
            conn.close()


class TestBackupDrive(unittest.TestCase):
    def test_backup_checksum_restore_and_rotation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db_path = root / "siga820.sqlite"
            local_bak = root / "backups"
            dest_bak = root / "gdrive"

            conn = sqlite3.connect(str(db_path))
            conn.execute("CREATE TABLE notas (id INTEGER PRIMARY KEY, valor TEXT)")
            conn.execute("INSERT INTO notas (valor) VALUES ('original')")
            conn.commit()
            conn.close()

            # Crear 4 backups conservando solo 2
            last_archive = None
            for _ in range(4):
                last_archive, sha_path = backup_drive.perform_backup(
                    db_path=db_path, local_dir=local_bak, dest_dir=dest_bak, keep_last=2
                )
                self.assertTrue(sha_path.exists())
                self.assertTrue(backup_drive.verify_checksum(last_archive, sha_path))

            self.assertEqual(len(list(local_bak.glob("siga820-backup-*.sql.gz"))), 2)
            self.assertEqual(len(list(dest_bak.glob("siga820-backup-*.sql.gz"))), 2)

            # Mutar base y restaurar
            conn = sqlite3.connect(str(db_path))
            conn.execute("UPDATE notas SET valor = 'modificado'")
            conn.commit()
            conn.close()

            safety = backup_drive.perform_restore(last_archive, db_path, local_backup_dir=local_bak)
            self.assertIsNotNone(safety)
            self.assertTrue(safety.exists())

            conn = sqlite3.connect(str(db_path))
            valor = conn.execute("SELECT valor FROM notas WHERE id = 1").fetchone()[0]
            conn.close()
            self.assertEqual(valor, "original")

            # Checksum corrupto debe fallar
            bad_sha = root / "bad.sha256"
            bad_sha.write_text("0" * 64 + f"  {last_archive.name}\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                backup_drive.verify_checksum(last_archive, bad_sha)


class TestCheckPii(unittest.TestCase):
    def test_detects_forbidden_paths_and_real_dnis(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "src").mkdir()
            (root / "src" / "clean.ts").write_text("export const ok = true;\n", encoding="utf-8")
            (root / ".env.example").write_text("AUTH_MODE=demo\n", encoding="utf-8")

            clean, violations = check_pii.run_check(root, explicit_dnis={"99888777"})
            self.assertTrue(clean, msg=f"Violaciones inesperadas: {violations}")

            # Agregar archivo prohibido + filtración de DNI sintético
            (root / ".env").write_text("SECRET=1\n", encoding="utf-8")
            (root / "src" / "leak.txt").write_text("dni=99.888.777\n", encoding="utf-8")

            clean2, violations2 = check_pii.run_check(root, explicit_dnis={"99888777"})
            self.assertFalse(clean2)
            joined = "\n".join(violations2)
            self.assertIn(".env", joined)
            self.assertIn("src/leak.txt:1", joined)
            # Jamás debe filtrar el valor del DNI en el mensaje de error
            self.assertNotIn("99888777", joined)
            self.assertNotIn("99.888.777", joined)


if __name__ == "__main__":
    unittest.main()
