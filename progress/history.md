# Bitácora — features cerradas y mantenimientos del harness

Archivo **append-only**. Se escribe al cerrar una feature, moviendo aquí el resumen de
`progress/current.md`. Sirve para no re-litigar decisiones ya tomadas.

---

## 2026-09-11 — Feature #4: `alta_de_usuarios_desde_la_aplicacion` → `done`

Las rutas del plugin `admin` de better-auth ya existían y ya funcionaban. Lo que no existía era forma
de usarlas: **las sirve el handler de better-auth como middleware de Express, no pasan por el
enrutador de NestJS, y por eso no aparecen en `/api/docs`**. Un contrato que no está escrito en ningún
lado es un contrato que cada consumidor adivina. Hoy las cuentas se creaban a mano en la base.

### Qué se entregó

Cuatro endpoints que son una **fachada delgada**: validan con zod, documentan en Swagger, y delegan
en `auth.api.*` reenviando las cabeceras de la petición.

| Método | Ruta |
|---|---|
| `POST` | `/api/users` |
| `POST` | `/api/users/:id/ban` |
| `DELETE` | `/api/users/:id/ban` |
| `PATCH` | `/api/users/:id/role` |

### La regla que sostiene todo

**La escritura la hace better-auth, no el repositorio.** Un usuario creado con `repository.save()`
queda sin fila en `auth_account`, o sea sin credencial: se crea sin error, aparece en el listado, y
no puede iniciar sesión nunca. El fallo no se ve al crearlo — se ve cuando la persona intenta entrar.
Hay una prueba que verifica que el repositorio **no** se usa para eso.

Lo mismo con `banned`: escribir la columna marca la fila, pero quien lo hace cumplir al iniciar sesión
es el plugin.

### Decisiones que conviene no re-litigar

- **Doble barrera a propósito.** `RolesGuard` comprueba el rol y better-auth lo vuelve a comprobar con
  las cabeceras reenviadas. Si alguien quitara el `@Roles` de un endpoint, la segunda sigue ahí.
- **`username` se escribe después del alta.** Es `input: false` en better-auth, así que la librería no
  lo acepta en el cuerpo. Es opcional porque es UNIQUE: un alta que falla por un campo de presentación
  es peor que un usuario sin él.
- **El tipo de `role` del plugin miente.** Declara `'user' | 'admin'` — sus roles por omisión, no los
  de este dominio. Se castea en dos sitios, comentado; la autoridad es el CHECK `ck_auth_user_role`.
- **No entra borrar usuarios, ni fijar la contraseña de otro, ni impersonar.** Los motivos están en
  `progress/design_alta_de_usuarios_desde_la_aplicacion.md`.

### Verificación

Nivel A en verde: `tsc` sin errores, `eslint --max-warnings=0` limpio, **217/217 pruebas en 18
suites**. Cobertura **84.8 / 83.95 / 74.55 / 66.33**; el piso **no se mueve** porque la holgura (4.8
puntos en líneas) es menor que los 5 que pide §4.

Nivel B: **tres casos nuevos declarados y NO ejecutados** — B8 (el usuario creado inicia sesión de
verdad), B9 (el vetado deja de entrar de inmediato) y B10 (un `client` recibe 403 en los cuatro
endpoints). Son justo lo que los mocks no pueden probar.

### Efecto en el otro repositorio

Esto desbloquea la feature #4 de `arancode-web` (`pantalla_de_usuarios`), que estaba `blocked`
esperando este contrato.

---

## 2026-09-10 — Feature #1: `base_del_producto` → `done`

Base del producto sobre NestJS 12 + TypeORM/PostgreSQL, con better-auth y contratos en zod.

### Decisiones de arranque (tomadas por el usuario, no inferidas)

1. **Dos repositorios hermanos** (`arancode-api`, `arancode-web`), cada uno con su harness completo. Un
   gate = un repo, y la regla de "una feature activa" no bloquea al front con el back.
2. **better-auth como dueño de la autenticación.** No hay emisión de credenciales propia: ni servicio
   de JWT, ni tabla de tokens, ni filtros de sesión escritos a mano.
3. **Alcance de datos:** aranceles, sinónimos, usuarios y búsquedas.
4. **Nombres normalizados:** dominio en snake_case, tablas `auth_*` con las columnas camelCase que
   better-auth consulta por nombre exacto.

### Qué se entregó

- **Esquema PostgreSQL** (`sql/001-esquema.sql`) con las cuatro tablas de better-auth, el dominio en
  snake_case, llaves foráneas que **sí se aplican**, y la función inmutable `arancode_normalizar` +
  índices GIN de trigramas (`sql/002-indices-busqueda.sql`) para búsqueda por subcadena sin acentos.
- **Cargador de esquema, datos e índices** (`scripts/db/cargar.mjs`) con el driver `pg`, sin depender
  de `psql`, e informando cada fila descartada con su motivo.
- **API completa**: aranceles (árbol paginado, ruta de ancestros por CTE recursivo, alta/edición
  transaccional/borrado), sinónimos, búsqueda en PostgreSQL, importación de Excel en dos modos,
  bitácora de búsquedas con consultas agregadas, perfil y listado de usuarios.
- **202 pruebas en 17 suites.** Cadena de calidad en verde: `build`, `tsc` (src y test), `eslint
  --max-warnings=0`, Jest.
- **Auditoría de dependencias en 0 vulnerabilidades**, con dos `overrides` justificados
  (`docs/verifications.md` §6.3).

### Reglas fijadas en esta pasada

Cada una está defendida por una prueba y por un comentario en el archivo donde vive. Se listan aquí
porque son las que un cambio posterior rompe sin que nada falle:

| Regla | Dónde vive | Qué pasa si se rompe |
|---|---|---|
| La importación de sinónimos escribe en `synonyms`, nunca en `tariffs` con `level 5` | `tariff-import.service.ts` | Aparecen relaciones n5→n5: sinónimos guardados como aranceles |
| El nivel 5 admite 9, 10 u 11 dígitos | `tariff-code.ts` | El 70% de la tabla queda sin padre |
| Nunca se reasigna la colección que se está recorriendo | `tariff-import.service.ts` | La respuesta trae una fila en vez del resumen |
| La importación acepta encabezados en español | `tariff-import.service.ts` | Un archivo válido se lee como cero filas, en silencio |
| La adopción de descendientes compara sobre dígitos, no sobre texto con puntos | `tariff-code.ts` | Un capítulo adopta aranceles de otro capítulo |
| `level` se deduce del código, nunca se acepta del cliente | `tariffs.service.ts` | Un código de 11 dígitos se guarda con nivel 1 |
| La señal de alta vs. edición de un sinónimo es el `id` | `tariff.dto.ts` | Un campo de auditoría enviado por error dispara la rama equivocada |
| El listado aplica `take`/`skip` con tope | `tariffs.service.ts` | 3 MB de JSON por carga de pantalla |
| La búsqueda ocurre en PostgreSQL, no en el navegador | `tariffs.service.ts` | El cliente descarga el catálogo completo |
| Los sinónimos de una página se traen en UNA consulta | `tariffs.service.ts` | N+1: 11,306 consultas, o un JOIN que multiplica filas |
| La edición de un arancel y sus sinónimos es transaccional | `tariffs.service.ts` | Un fallo a la mitad deja los sinónimos incompletos |
| Todo endpoint de escritura exige rol de administrador | `tariffs.controller.ts` | Cualquier usuario autenticado reescribe la tabla |
| El perfil enumera lo que SALE, no lo que se quita | `user.dto.ts` | Una columna nueva sale por la API sola |

Dos decisiones de negocio quedaron abiertas como features `pending`/`blocked`: #2 (los 158 aranceles
que en realidad son sinónimos) y #3 (el arancel sin código).

### Estado de los datos cargados

`pnpm run db:cargar`:

```
auth_user            8
auth_account         8
tariffs          11306
tariffs.parent_id 11207
synonyms          2839
searches           354
```

Descartes reportados: **215 sinónimos duplicados exactos** (el esquema aplica
`UNIQUE (tariff_id, description)`) y **1 arancel con el código en blanco** — el `8685`, que entra con
el marcador `SIN-CODIGO-8685` en vez de perderse con sus 4 sinónimos.

Verificaciones sobre el dato, no supuestos:

- **0 huérfanos.** Las 11,207 relaciones apuntan a filas existentes.
- **11,048 de 11,207 relaciones se deducen exactamente** del código del hijo. El resto son saltos de
  nivel legítimos (el árbol tiene huecos) más las 158 relaciones n5→n5.
- **99 aranceles sin padre**: son los capítulos raíz, no huérfanos.

### Prueba Nivel B — declarada

- **Ejecutado:** la carga completa de datos, con su informe revisado descarte por descarte. Es la
  evidencia del criterio 7.
- **Ejecutado:** `bcrypt.compare` contra un hash con prefijo `2y` — confirmado que devuelve `false`
  sin normalizar y `true` tras normalizar (`src/auth/auth.config.spec.ts`). Es la mitad verificable del
  criterio 2.
- **EJECUTADO el 2026-09-10:** `pnpm run test:e2e:docker` — **13/13 en verde** contra PostgreSQL 17 en
  Docker. Cubre B2 (ciclo de sesión), B3 (login real con un hash de prefijo `2y`), B5 (guards y formato
  en la cadena real de Express), B6 (autorización por rol) y B7 (esquema, tablas de better-auth y
  búsqueda sin acentos).
- **EJECUTADO el 2026-09-10:** `pnpm run db:cargar` contra PostgreSQL real, con los datos completos.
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
