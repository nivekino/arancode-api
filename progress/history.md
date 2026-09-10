# Bitácora — features cerradas y mantenimientos del harness

Archivo **append-only**. Se escribe al cerrar una feature, moviendo aquí el resumen de
`progress/current.md`. Sirve para no re-litigar decisiones ya tomadas.

---

## 2026-09-10 — Feature #1: `migracion_base_desde_arancode` → `done`

Migración de **AranCode** (CodeIgniter 4 + MySQL/MyISAM) a NestJS 12 + TypeORM/PostgreSQL, con
better-auth y contratos en zod.

### Decisiones de arranque (tomadas por el usuario, no inferidas)

1. **Dos repositorios hermanos** (`arancode-api`, `arancode-web`), cada uno con su harness completo. Un
   gate = un repo, y la regla de "una feature activa" no bloquea al front con el back.
2. **better-auth como dueño de la autenticación.** Se retiran `JwtService`, la tabla `auth_tokens` y los
   tres filtros JWT del origen.
3. **Se migran esquema + aranceles + sinónimos + usuarios + búsquedas.** Se descartan `auth_tokens`
   (sesiones vivas sin equivalente) y `migrations` (bitácora del migrador de CodeIgniter).
4. **Nombres normalizados**, con el mapeo columna por columna en `docs/01-plan-migracion.md` §3.

### Qué se entregó

- **Esquema PostgreSQL** (`sql/001-esquema.sql`) con las cuatro tablas de better-auth, el dominio en
  snake_case, llaves foráneas que **sí se aplican**, y la función inmutable `arancode_normalizar` +
  índices GIN de trigramas (`sql/002-indices-busqueda.sql`) para búsqueda por subcadena sin acentos.
- **Convertidor del volcado** (`scripts/migracion/mysql-a-postgres.mjs`): parsea el `.sql` directamente
  —no requiere MySQL instalado— e informa cada fila descartada con su motivo.
- **Cargador** (`scripts/migracion/cargar-postgres.mjs`) con el driver `pg`, sin depender de `psql`.
- **API completa**: aranceles (árbol paginado, ruta de ancestros por CTE recursivo, alta/edición
  transaccional/borrado), sinónimos, búsqueda en PostgreSQL, importación de Excel en dos modos,
  bitácora de búsquedas con consultas agregadas, perfil y listado de usuarios.
- **202 pruebas en 17 suites.** Cadena de calidad en verde: `build`, `tsc` (src y test), `eslint
  --max-warnings=0`, Jest.
- **Auditoría de dependencias en 0 vulnerabilidades**, con dos `overrides` justificados
  (`docs/verifications.md` §6.3).

### Defectos del origen corregidos en el paso

Cada uno con su evidencia en `docs/00-analisis-origen.md`:

| # | Defecto | Cómo se detectó |
|---|---|---|
| 2.1 | El botón de eliminar del árbol llamaba a `DELETE /tariffs/:id`, ruta **no declarada** | Leído: `index.js` vs. `Routes.php` |
| 2.2 | «Importar sinónimos» insertaba en la tabla `tariffs` con `level 5` | **158 relaciones n5→n5** en el volcado |
| 2.3 | `import` reasignaba la variable del `foreach`; la respuesta devolvía una fila, no el resumen | Leído |
| 2.4 | La importación exigía encabezados en inglés y fallaba en silencio con cero filas | Leído |
| 2.5 | `get_parent_id_by_code` usaba `/^\d{9,10,11}$/` — cuantificador **inválido** en PCRE | Leído; afecta al **70%** de la tabla |
| 2.6 | La adopción de descendientes comparaba texto con puntos y podía cruzar capítulos | Leído |
| 2.7 | `level` se aceptaba del cuerpo de la petición | Leído |
| 2.8 | El sinónimo existente se distinguía del nuevo por `created_at` | Leído |
| 3.1 | El listado leía `take`/`skip` y **no los usaba**: 3 MB de JSON por carga | Leído |
| 3.2 | La búsqueda ocurría **en el navegador**, sobre el catálogo completo | Leído |
| 3.3 | Las **dos** variantes del N+1, en el mismo archivo | Leído |
| 3.4 | Sin transacciones en la edición de un arancel y sus sinónimos | Leído |
| 4.1 | **Sin autorización:** el `role` viajaba en el token y nadie lo consultaba | Leído |
| 4.4 | La contraseña se quitaba a mano, en dos lugares | Leído |

Los defectos que **no** se corrigieron por ser decisiones de negocio quedaron como features
`pending`/`blocked`: #2 (los 158 aranceles que son sinónimos) y #3 (el arancel sin código).

### Estado de los datos migrados

`pnpm run db:convertir` sobre `raulzpxr_arancode.sql`:

```
auth_user            8
auth_account         8
tariffs          11306
tariffs.parent_id 11207
synonyms          2839
searches           354
```

Descartes reportados: **215 sinónimos duplicados exactos** (el esquema nuevo agrega
`UNIQUE (tariff_id, description)`, que el origen no tenía) y **1 arancel con el código en blanco** — el
`8685`, que entra con el marcador `SIN-CODIGO-8685` en vez de perderse con sus 4 sinónimos.

Verificaciones sobre el dato, no supuestos:

- **0 huérfanos.** Las 11,207 relaciones apuntan a filas existentes, aunque MyISAM no aplicaba las
  llaves foráneas.
- **11,048 de 11,207 relaciones se deducen exactamente** del código del hijo. El resto son saltos de
  nivel legítimos (el árbol tiene huecos) más las 158 del defecto 2.2.
- **99 aranceles sin padre**: son los capítulos raíz, no huérfanos.

### Prueba Nivel B — declarada

- **Ejecutado:** la conversión completa (`pnpm run db:convertir`) contra el volcado real, con su informe
  revisado descarte por descarte. Es la evidencia del criterio 7.
- **Ejecutado:** `bcrypt.compare` contra un hash con prefijo `2y` — confirmado que devuelve `false`
  sin normalizar y `true` tras normalizar (`src/auth/auth.config.spec.ts`). Es la mitad verificable del
  criterio 2.
- **EJECUTADO el 2026-09-10:** `pnpm run test:e2e:docker` — **13/13 en verde** contra PostgreSQL 17 en
  Docker. Cubre B2 (ciclo de sesión), B3 (login real con el hash heredado `2y`), B5 (guards y formato
  en la cadena real de Express), B6 (autorización por rol) y B7 (esquema, tablas de better-auth y
  búsqueda sin acentos).
- **EJECUTADO el 2026-09-10:** `pnpm run db:cargar` contra PostgreSQL real, con el volcado completo.
  Conteos: **11,306 aranceles, 11,207 con padre, 2,839 sinónimos, 8 usuarios, 354 búsquedas**, y la
  comprobación final del cargador en verde — *"búsqueda sin acentos operativa: CRUSTACEOS encuentra 15
  arancel(es)"*, que valida la cadena `arancode_normalizar()` + índices GIN de trigramas de punta a
  punta.
- **EJECUTADO el 2026-09-10:** arranque de `dist/main.js` (el build, no el modo desarrollo) contra esa
  base: `GET /api/` responde con `"database":"up"`.

**La primera ejecución del Nivel B encontró cuatro defectos**, los cuatro invisibles para el Nivel A y
registrados en `docs/verifications.md` §5:

1. `arancode_normalizar()` rompía `CREATE INDEX`: `CREATE INDEX` evalúa la expresión con el
   `search_path` reducido a `pg_catalog`, así que `'unaccent'::regdictionary` sin calificar no resolvía
   — pese a funcionar en cualquier sesión normal.
2. `express` era una dependencia **fantasma**: se usa en `main.ts` (`express.json()`) y solo estaba
   declarado `@types/express`. `dist/main.js` no habría arrancado.
3. El **pool de better-auth nunca se cerraba**: vivía dentro de `crearAuth()` y nadie tenía la
   referencia. Ahora es el proveedor `AUTH_POOL`, `AuthModule` lo cierra en `onModuleDestroy` y
   `main.ts` llama a `enableShutdownHooks()`.
4. El `Dockerfile` no copiaba `pnpm-workspace.yaml`, donde viven los `overrides` y el `catalog`:
   `--frozen-lockfile` abortaba con `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`.

### Verificación Nivel A

```
eslint . --max-warnings=0     limpio
tsc --noEmit (src y test)     0 errores
nest build                    correcto
jest                          202/202 en 17 suites
cobertura                     84.42 / 83.67 / 75 / 66.23  (piso 80/80/71/62)
pnpm audit                     0 vulnerabilidades
```

Baseline de advertencias de deuda: **0**. Registrado en `docs/verifications.md` §4.

### Bitácora de pruebas negativas de esta pasada

Cinco verificaciones se rompieron a propósito y **dos encontraron defectos reales en lo que se estaba
escribiendo**. El detalle está en `docs/verifications.md` §5; el resumen:

- `z.url()` **acepta** `localhost:5173` como URL válida. La validación de `CORS_ORIGINS` se endureció.
- `eslint --fix` **borró** una aserción de tipo necesaria y dejó un archivo sin compilar; como el hook
  `PostToolUse` lo corre en cada guardado, el tooling reintroducía el defecto. Se reescribió el bucle
  para no necesitar la aserción.

### Nota de entorno

`.nvmrc` acuerda **24.21.0** (el último parche de la línea 24 LTS) y la máquina de desarrollo tiene
**24.20.0**. El gate lo reporta como advertencia de **entorno** — no cuenta para el baseline — y se
resuelve actualizando Node, no bajando el `.nvmrc`.
