# =============================================================================
# SIGA 820 — Makefile Centralizado (100% aislado dentro de .venv/)
# ISET N° 820 · Trelew, Chubut
# =============================================================================

SHELL := /bin/bash
.DEFAULT_GOAL := help

VENV_DIR := $(CURDIR)/.venv
VENV_BIN := $(VENV_DIR)/bin
export PATH := $(VENV_BIN):$(PATH)
export NPM_CONFIG_CACHE := $(VENV_DIR)/.npm-cache

PYTHON := $(VENV_BIN)/python
NODE := $(VENV_BIN)/node
NPM := $(VENV_BIN)/npm
NPX := $(VENV_BIN)/npx

NODE_SQLITE_FLAG := --experimental-sqlite
DB_LOCAL := $(CURDIR)/.data/siga820.sqlite
BACKUP_DIR ?= $(CURDIR)/backups
ZIP_DOCS ?= docs/ISET 820 - Estudiantes-20261225T225409Z-1-001.zip

# Colores ANSI
CYAN := \033[36m
GREEN := \033[32m
AMBER := \033[33m
BOLD := \033[1m
RESET := \033[0m

.PHONY: help setup dev dev-api dev-web preview build build-web build-worker \
        test test-unit test-scanner test-api test-python test-watch typecheck \
        db-migrate db-seed db-reset seed-from-zip etl-dry-run etl-apply \
        backup backup-remote restore mount-drive check-pii deploy clean

help: ## Muestra todos los comandos disponibles de SIGA 820
	@echo ""
	@echo "$(BOLD)$(CYAN)SIGA 820 — ISET N° 820 (Trelew, Chubut)$(RESET)"
	@echo "Todos los comandos se ejecutan aislados dentro de $(BOLD).venv/$(RESET)"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  $(GREEN)%-18s$(RESET) %s\n", $$1, $$2}'
	@echo ""

setup: ## Crea .venv (Python + Node 22 via nodeenv) e instala dependencias aisladas
	@if [ ! -x "$(PYTHON)" ]; then \
		echo "$(CYAN)→ Creando virtualenv con uv...$(RESET)"; \
		uv venv $(VENV_DIR); \
	fi
	@if [ ! -x "$(NODE)" ]; then \
		echo "$(CYAN)→ Instalando Node 22.15.0 dentro de .venv con nodeenv...$(RESET)"; \
		uv pip install --python $(PYTHON) nodeenv; \
		$(VENV_BIN)/nodeenv -p --node=22.15.0 --prebuilt; \
	fi
	@echo "$(CYAN)→ Instalando dependencias de frontend/build en .venv...$(RESET)"
	@$(NPM) install --no-audit --no-fund
	@echo "$(GREEN)✓ Entorno .venv listo.$(RESET)"

dev-api: ## Levanta la API Hono local (puerto 8787) con SQLite en .data/
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPM) run dev:api

dev-web: ## Levanta Vite dev server (puerto 5173) con proxy hacia /api
	@$(NPM) run dev:web

dev: ## Levanta API local + Vite dev server simultáneamente
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPM) run dev:api & API_PID=$$!; \
	trap "kill $$API_PID 2>/dev/null || true" EXIT INT TERM; \
	$(NPM) run dev:web

preview: build-web ## Compila el frontend y sirve la app completa en http://localhost:8787
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) tsx src/server/dev-server.ts --preview

build-web: ## Compila React + TypeScript + Vite a estáticos en dist/client/
	@$(NPM) exec vite build

build-worker: ## Verifica bundle puro Web Standards de Cloudflare Worker (dry-run)
	@$(NPX) wrangler deploy --dry-run --outdir dist/worker
	@echo "$(GREEN)✓ Bundle del Worker generado en dist/worker/$(RESET)"

build: build-web build-worker ## Compila frontend estático y valida el Worker ultra-liviano

typecheck: ## Verifica tipos TypeScript estrictos (sin emitir archivos)
	@$(NPX) tsc --noEmit

test-unit: ## Ejecuta tests del motor de dominio (correlatividades, notas, promedios)
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) vitest run tests/domain

test-scanner: ## Ejecuta tests del escáner móvil client-side y escritor PDF 1.4 nativo
	@$(NPX) vitest run tests/scanner

test-api: ## Ejecuta tests de integración de la API Hono contra SQLite en memoria
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) vitest run tests/api

test-python: ## Ejecuta tests de scripts Python (ETL Excel, backup/restore, check-pii)
	@$(PYTHON) -m unittest discover -s tests/python -v

test: test-unit test-scanner test-api test-python ## Ejecuta TODA la suite de tests (TS + Scanner + API + Python)
	@echo "$(GREEN)✓ Toda la suite de tests pasó.$(RESET)"

test-watch: ## Ejecuta Vitest en modo watch interactivo
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) vitest

db-migrate: ## Aplica migraciones SQLite locales en .data/siga820.sqlite
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) tsx scripts/db-cli.ts migrate

db-seed: ## Carga los 9 planes curriculares y el dataset demo ficticio
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) tsx scripts/db-cli.ts seed

db-reset: ## Borra y recrea la base de datos local desde cero (SOLO DESARROLLO)
	@NODE_OPTIONS="$(NODE_SQLITE_FLAG)" $(NPX) tsx scripts/db-cli.ts reset

seed-from-zip: ## Genera data/seed-data-real.json (gitignored) desde el ZIP oficial en docs/
	@$(PYTHON) scripts/generate_seed_from_zip.py --input "$(ZIP_DOCS)" --out-dir data
	@echo "$(GREEN)✓ Seed generada en data/seed-data-real.json (ignorada por git).$(RESET)"
	@echo "$(AMBER)→ Subila desde el panel Admin → Carga de Seed Data.$(RESET)"

etl-dry-run: ## Audita el Excel oficial sin modificar la DB y genera reporte-errores.csv
	@$(PYTHON) scripts/import_excel.py --input "$(ZIP_DOCS)" --dry-run --out-dir data

etl-apply: ## Genera SQL idempotente desde el Excel oficial para D1/SQLite
	@$(PYTHON) scripts/import_excel.py --input "$(ZIP_DOCS)" --apply --out-dir data

backup: ## Crea snapshot atómico (.sql.gz + .sha256) y lo copia a BACKUP_DIR (ej. Google Drive FUSE)
	@$(PYTHON) scripts/backup_drive.py backup --db "$(DB_LOCAL)" --dest "$(BACKUP_DIR)"

backup-remote: ## Exporta snapshot remoto desde Cloudflare D1 y lo copia a BACKUP_DIR
	@$(PYTHON) scripts/backup_drive.py backup --remote --dest "$(BACKUP_DIR)"

restore: ## Restaura desde FILE=backups/archivo.sql.gz (hace backup preventivo antes)
	@if [ -z "$(FILE)" ]; then echo "Uso: make restore FILE=backups/siga820-*.sql.gz"; exit 1; fi
	@$(PYTHON) scripts/backup_drive.py restore --file "$(FILE)" --db "$(DB_LOCAL)"

mount-drive: ## Muestra estado de Google Drive Desktop / rclone FUSE y comandos de montaje
	@$(PYTHON) scripts/backup_drive.py mount-info

check-pii: ## Guardrail anti-PII: bloquea ZIPs, Excel, seed-data real, .env y DNIs reales en git
	@$(PYTHON) scripts/check_pii.py

deploy: check-pii typecheck test build ## Valida PII + tipos + tests + build y despliega en Cloudflare Workers
	@$(NPX) wrangler deploy

clean: ## Limpia artefactos temporales de build y caches (mantiene .venv y data/)
	@rm -rf dist coverage .vite .wrangler/tmp
	@echo "$(GREEN)✓ Artefactos temporales eliminados.$(RESET)"
