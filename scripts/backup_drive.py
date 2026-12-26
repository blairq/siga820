#!/usr/bin/env python3
"""
Respaldo y restauración segura para SIGA 820 (SQLite local y Cloudflare D1 remoto).
Solo biblioteca estándar de Python 3.

Subcomandos:
  backup      Dump atómico (VACUUM INTO -> .sql.gz + .sha256), copia a Google Drive / rclone y rotación.
  restore     Verifica checksum, genera pre-backup de seguridad y restaura SQLite desde .sql.gz / .sql.
  mount-info  Detecta Google Drive Desktop / rclone / FUSE en macOS/Linux y muestra comandos listos.
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import os
import platform
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import List, Optional, Sequence

DEFAULT_DB = Path(".data/siga820.sqlite")
DEFAULT_LOCAL_BACKUP_DIR = Path("backups")
DEFAULT_KEEP_LAST = int(os.environ.get("KEEP_LAST", "30"))
BACKUP_PREFIX = "siga820-backup-"


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def write_checksum(archive_path: Path) -> Path:
    digest = compute_sha256(archive_path)
    sha_path = Path(str(archive_path) + ".sha256")
    sha_path.write_text(f"{digest}  {archive_path.name}\n", encoding="utf-8")
    return sha_path


def verify_checksum(archive_path: Path, checksum_path: Optional[Path] = None) -> bool:
    sha_path = checksum_path or Path(str(archive_path) + ".sha256")
    if not sha_path.exists():
        return True
    expected_line = sha_path.read_text(encoding="utf-8").strip()
    if not expected_line:
        raise ValueError(f"Archivo de checksum vacío: {sha_path}")
    expected_hash = expected_line.split()[0].lower()
    actual_hash = compute_sha256(archive_path).lower()
    if expected_hash != actual_hash:
        raise ValueError(
            f"Checksum SHA-256 inválido para {archive_path.name}: esperado {expected_hash}, actual {actual_hash}"
        )
    return True


def rotate_backups(directory: Path, keep_last: int) -> List[Path]:
    """Conserva únicamente los `keep_last` backups más recientes y elimina los anteriores."""
    if keep_last < 1:
        return []
    archives = sorted(
        (p for p in directory.glob(f"{BACKUP_PREFIX}*.sql.gz") if p.is_file()),
        key=lambda p: p.name,
        reverse=True,
    )
    removed: List[Path] = []
    for old in archives[keep_last:]:
        old.unlink(missing_ok=True)
        sha = Path(str(old) + ".sha256")
        if sha.exists():
            sha.unlink(missing_ok=True)
        removed.append(old)
    return removed


def _dump_sqlite_atomic_to_sql(db_path: Path) -> bytes:
    """Usa VACUUM INTO a un archivo temporal para obtener una instantánea consistente y luego iterdump()."""
    if not db_path.exists():
        raise FileNotFoundError(f"No existe la base de datos SQLite: {db_path}")

    with tempfile.TemporaryDirectory() as tmpdir:
        snapshot = Path(tmpdir) / "snapshot.sqlite"
        conn = sqlite3.connect(str(db_path))
        try:
            escaped = str(snapshot).replace("'", "''")
            conn.execute(f"VACUUM INTO '{escaped}'")
        finally:
            conn.close()

        snap_conn = sqlite3.connect(str(snapshot))
        try:
            sql_lines = "\n".join(snap_conn.iterdump()) + "\n"
        finally:
            snap_conn.close()

    return sql_lines.encode("utf-8")


def _dump_remote_d1_to_sql(database_name: str) -> bytes:
    wrangler = shutil.which("wrangler") or shutil.which("npx")
    if not wrangler:
        raise RuntimeError("No se encontró 'wrangler' ni 'npx' en PATH para exportar D1 remoto.")

    with tempfile.TemporaryDirectory() as tmpdir:
        out_sql = Path(tmpdir) / "d1_export.sql"
        cmd = (
            [wrangler, "d1", "export", database_name, "--remote", "--output", str(out_sql)]
            if Path(wrangler).name == "wrangler"
            else [wrangler, "wrangler", "d1", "export", database_name, "--remote", "--output", str(out_sql)]
        )
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"Error al ejecutar wrangler d1 export: {proc.stderr.strip() or proc.stdout.strip()}")
        return out_sql.read_bytes()


def perform_backup(
    db_path: Path,
    local_dir: Path,
    dest_dir: Optional[Path] = None,
    keep_last: int = DEFAULT_KEEP_LAST,
    remote: bool = False,
    d1_name: str = "siga820-db",
    prefix: str = BACKUP_PREFIX,
) -> tuple[Path, Path]:
    local_dir.mkdir(parents=True, exist_ok=True)
    ts = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    archive_path = local_dir / f"{prefix}{ts}.sql.gz"

    if remote:
        sql_bytes = _dump_remote_d1_to_sql(d1_name)
    else:
        sql_bytes = _dump_sqlite_atomic_to_sql(db_path)

    with gzip.open(archive_path, "wb", compresslevel=9) as gz:
        gz.write(sql_bytes)

    sha_path = write_checksum(archive_path)

    if dest_dir is not None:
        dest_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(archive_path, dest_dir / archive_path.name)
        shutil.copy2(sha_path, dest_dir / sha_path.name)
        rotate_backups(dest_dir, keep_last)

    rotate_backups(local_dir, keep_last)
    return archive_path, sha_path


def perform_restore(
    backup_file: Path,
    db_path: Path,
    local_backup_dir: Path = DEFAULT_LOCAL_BACKUP_DIR,
    checksum_path: Optional[Path] = None,
) -> Optional[Path]:
    if not backup_file.exists():
        raise FileNotFoundError(f"No existe el archivo de backup: {backup_file}")

    verify_checksum(backup_file, checksum_path)

    safety_backup: Optional[Path] = None
    if db_path.exists():
        safety_backup, _ = perform_backup(
            db_path=db_path,
            local_dir=local_backup_dir,
            dest_dir=None,
            keep_last=DEFAULT_KEEP_LAST,
            prefix=f"{BACKUP_PREFIX}pre-restore-",
        )

    if backup_file.suffix.lower() == ".gz":
        with gzip.open(backup_file, "rb") as gz:
            sql_text = gz.read().decode("utf-8")
    else:
        sql_text = backup_file.read_text(encoding="utf-8")

    db_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "restored.sqlite"
        conn = sqlite3.connect(str(tmp_db))
        try:
            conn.executescript(sql_text)
            conn.commit()
        finally:
            conn.close()
        shutil.move(str(tmp_db), str(db_path))

    return safety_backup


def cmd_backup(args: argparse.Namespace) -> int:
    db_path = Path(args.db)
    local_dir = Path(args.local_dir)
    dest_raw = args.dest or os.environ.get("BACKUP_DIR")
    dest_dir = Path(dest_raw) if dest_raw else None
    keep_last = args.keep

    archive_path, sha_path = perform_backup(
        db_path=db_path,
        local_dir=local_dir,
        dest_dir=dest_dir,
        keep_last=keep_last,
        remote=args.remote,
        d1_name=args.d1_name,
    )
    print(f"Backup creado: {archive_path}")
    print(f"Checksum SHA-256: {sha_path}")
    if dest_dir is not None:
        print(f"Copia enviada a destino externo: {dest_dir}")
    print(f"Rotación aplicada: conservando últimos {keep_last} backups.")
    return 0


def cmd_restore(args: argparse.Namespace) -> int:
    backup_file = Path(args.file)
    db_path = Path(args.db)
    local_dir = Path(args.local_dir)
    checksum_path = Path(args.checksum) if args.checksum else None

    safety = perform_restore(
        backup_file=backup_file,
        db_path=db_path,
        local_backup_dir=local_dir,
        checksum_path=checksum_path,
    )
    if safety:
        print(f"Pre-backup de seguridad guardado en: {safety}")
    print(f"Base restaurada correctamente en: {db_path}")
    return 0


def cmd_mount_info(_args: argparse.Namespace) -> int:
    system = platform.system()
    print(f"Sistema operativo detectado: {system}")

    # Google Drive Desktop
    gdrive_candidates: List[Path] = []
    home = Path.home()
    if system == "Darwin":
        cloud_storage = home / "Library" / "CloudStorage"
        if cloud_storage.exists():
            gdrive_candidates.extend(sorted(cloud_storage.glob("GoogleDrive-*")))
        vol_gdrive = Path("/Volumes/GoogleDrive")
        if vol_gdrive.exists():
            gdrive_candidates.append(vol_gdrive)
    else:
        for base in [home / "GoogleDrive", Path("/mnt/gdrive"), Path("/media/gdrive")]:
            if base.exists():
                gdrive_candidates.append(base)

    if gdrive_candidates:
        print("Rutas de Google Drive detectadas:")
        for p in gdrive_candidates:
            print(f"  - {p}")
    else:
        print("No se detectaron rutas locales de Google Drive Desktop.")

    # rclone
    rclone_bin = shutil.which("rclone")
    if rclone_bin:
        print(f"rclone disponible en: {rclone_bin}")
    else:
        print("rclone no está instalado en PATH.")

    # Puntos de montaje FUSE / rclone
    mount_bin = shutil.which("mount")
    if mount_bin:
        proc = subprocess.run([mount_bin], capture_output=True, text=True, check=False)
        fuse_lines = [
            ln for ln in proc.stdout.splitlines()
            if any(k in ln.lower() for k in ("fuse", "rclone", "gdrive", "google"))
        ]
        if fuse_lines:
            print("Montajes FUSE/rclone activos:")
            for ln in fuse_lines:
                print(f"  - {ln}")
        else:
            print("Sin montajes FUSE/rclone activos.")

    print("\nComandos sugeridos:")
    if system == "Darwin":
        print("  # Opción A: Google Drive Desktop (ejemplo)")
        print('  export BACKUP_DIR="$HOME/Library/CloudStorage/GoogleDrive-admin@isettrelew.edu.ar/Mi unidad/SIGA820-Backups"')
        print("  # Opción B: rclone (instalar con Homebrew)")
        print("  brew install rclone && rclone config")
        print("  mkdir -p ~/mnt/gdrive && rclone mount gdrive:SIGA820-Backups ~/mnt/gdrive --vfs-cache-mode writes --daemon")
    else:
        print("  # rclone + FUSE en Linux")
        print("  sudo apt install -y rclone fuse3 && rclone config")
        print("  mkdir -p ~/mnt/gdrive && rclone mount gdrive:SIGA820-Backups ~/mnt/gdrive --vfs-cache-mode writes --daemon")
    print('  .venv/bin/python scripts/backup_drive.py backup --dest "$BACKUP_DIR"')
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Backup, restore y diagnóstico de almacenamiento para SIGA 820.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_bak = sub.add_parser("backup", help="Crea backup .sql.gz + .sha256 y rota archivos antiguos.")
    p_bak.add_argument("--db", default=str(DEFAULT_DB), help="Ruta a la base SQLite local.")
    p_bak.add_argument("--local-dir", default=str(DEFAULT_LOCAL_BACKUP_DIR), help="Carpeta local de backups.")
    p_bak.add_argument("--dest", default=None, help="Ruta externa (Google Drive Desktop / rclone mount). O env BACKUP_DIR.")
    p_bak.add_argument("--keep", type=int, default=DEFAULT_KEEP_LAST, help="Cantidad de backups a conservar.")
    p_bak.add_argument("--remote", action="store_true", help="Exporta desde Cloudflare D1 remoto vía wrangler.")
    p_bak.add_argument("--d1-name", default="siga820-db", help="Nombre de la base D1 remota.")
    p_bak.set_defaults(func=cmd_backup)

    p_res = sub.add_parser("restore", help="Restaura SQLite desde un .sql.gz o .sql con pre-backup automático.")
    p_res.add_argument("--file", required=True, help="Archivo .sql.gz o .sql a restaurar.")
    p_res.add_argument("--db", default=str(DEFAULT_DB), help="Ruta de destino de la base SQLite.")
    p_res.add_argument("--local-dir", default=str(DEFAULT_LOCAL_BACKUP_DIR), help="Carpeta donde guardar el pre-backup.")
    p_res.add_argument("--checksum", default=None, help="Archivo .sha256 opcional para verificar integridad.")
    p_res.set_defaults(func=cmd_restore)

    p_info = sub.add_parser("mount-info", help="Verifica disponibilidad de Google Drive Desktop, rclone y FUSE.")
    p_info.set_defaults(func=cmd_mount_info)

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
