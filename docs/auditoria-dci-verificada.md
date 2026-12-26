# Auditoría Documental Verificada — Diseños Curriculares ISET N° 820

Este documento resume las verificaciones realizadas directamente sobre los **5 Diseños Curriculares Jurisdiccionales (DCI)** oficiales del Ministerio de Educación de la Provincia del Chubut y la estructura del libro operativo `LIBRO DE NOTAS ISET 820.xlsx`.

> **Privacidad:** Este informe no contiene nombres, DNIs ni datos personales reales de estudiantes.

---

## 1. Correcciones Confirmadas sobre los PDFs Oficiales

| Carrera | Código | Normativa Oficial Verificada | Hallazgo / Corrección Aplicada |
|---|---|---|---|
| **Confección de Indumentaria y Productos Textiles** | `Confección2020` | DCI 2019 (DGES Chubut) | 28 UC, 2.544 HC / 1.696 HR. UC 28 (*Práctica Profesional II*) exige **todas las de 2° año regulares** y **todas las de 1° año aprobadas**. |
| **Gestión Administrativa orientada a la Producción** | `GestiónAdministrativa2019` | **Res. ME N° 409/18** (01/10/2018) | Inspección visual de hojas 22–23 del escaneo oficial: las correlativas de UC 7 y UC 9–20 corresponden a **"Cursada aprobada"** (`REQUIERE_REGULAR`). **UC 8 (*Estadística*) no posee correlativas**. UC 21 y UC 22 exigen **todas las UC de 1° y 2° año aprobadas**. |
| **Logística** | `Logística2023` | DCI 2022 (DGES Chubut) | 24 UC, 2.792 HC / 1.861 HR, 100% Anual, **triple eje** (Regular cursar / Aprobada cursar / Aprobada para aprobar final). Corregidas contra págs. 17–18: UC 16 (reg y aprobFinal: `[2, 3, 4, 7]`), UC 17 (reg/aprobFinal: `[11, 15]`, aprobCursar: `[7, 8]` — fiel al DCI impreso, marcado para revisión de Secretaría), UC 18 (reg/aprobFinal: `[11, 14]`, aprobCursar: `[7, 9]`), UC 19 (reg/aprobFinal: `[14]`, aprobCursar: `[7]`), UC 24 (*Práctica Profesional Integral*) con **pareja pedagógica (2 docentes)**. |
| **Producción de Multimedios** | `Multimedios2022` | DCI 2022 (DGES Chubut) | 20 UC, 2.984 HC / 1.989 HR, 100% Anual. Corrige el error del libro Excel que omitía la UC 15 en el analítico y mantenía `TotalMaterias = 22` del plan 2015. |
| **Gestión Integrada de la Calidad** | `Calidad2017` | **Res. ME N° 103/17** (21/03/2017) | Se corrige el número de resolución oficial (es **103/17**, no 303/17). 29 UC, 3.328 HC / 2.219 HR. **Pareja pedagógica (2 docentes)** en UC 1, UC 3 y UC 24. |

## 2. Planes Históricos (Modo Archivo)

La hoja `Parámetros` del libro operativo referencia 4 planes anteriores que SIGA 820 preserva en modo consulta/archivo:
- `Multimedios2015` (22 UC)
- `Logística2017` (30 UC)
- `EconomíaSocial2019` (24 UC)
- `GestiónAdministrativa2014` (24 UC)

## 3. Métricas Agregadas Verificadas del Libro Operativo (Anonimizadas)

| Carrera | Filas con identidad | DNIs únicos | Duplicados intra-carrera | Cohortes presentes |
|---|---:|---:|---:|---|
| Confección 2020 | 124 | 123 | 1 | 2024, 2025, 2026 |
| Gestión Administrativa 2019 | 107 | 105 | 2 | 2024, 2025, 2026 |
| Logística 2023 | 107 | 107 | 0 | 2024, 2025, 2026 |
| Multimedios 2022 | 149 | 147 | 1 | 2024, 2025, 2026 |
| Calidad 2017 | 97 | 94 | 3 | 2017, 2024, 2025, 2026 |
| **Total único transversal** | **584** | **571** | **7** | **5 estudiantes multi-carrera** |

## 4. Fallas Estructurales Corregidas por SIGA 820

1. Analíticos rotos (`#NAME?` y `#REF!`) reemplazados por cálculo relacional determinista en backend.
2. Nombres oficiales corruptos (`"f"`, `"flores"`) reemplazados por catálogo normalizado `planes_estudio`.
3. Sobrescritura de notas eliminada mediante la tabla inmutable **append-only `calificaciones`**.
4. Reglas RAM (Res. MECH 640/14) aplicadas en servidor y cliente para impedir inconsistencias nota/condición.
5. Validación de fechas, notas y DNIs automatizada en `scripts/generate_seed_from_zip.py` y `scripts/import_excel.py` con exportación de `reporte-errores.csv`.
