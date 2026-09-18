# Revisión — feature #6 `exportacion_a_excel`

**Fecha:** 2026-09-11 · **Rama:** `feature/exportacion-a-excel` · **Estado al revisar:**
`in_review` (el implementer la dejó en `green`; ver observación O2).

**Vara de medir:** [`CHECKPOINTS.MD`](../CHECKPOINTS.MD). Baseline y piso de cobertura leídos de
[`docs/verifications.md`](../docs/verifications.md) §4 **en el momento de revisar**, no de memoria.

**Todos los números de este documento los medí yo.** No se tomó ninguno del
`progress/impl_exportacion_a_excel.md`; los que coinciden, coinciden porque se volvieron a medir.

---

## 1. Nivel A

### El gate

```
node scripts/harness/verify.mjs      →  [FAIL] 1 error(es), 1 advertencia(s)
```

Corrido por mí. El desglose, check por check:

| Check | Resultado |
|---|---|
| 1 — archivos base | `[OK]` los 25 archivos base existen |
| 1b — toolset de subagentes | `[OK]` 4 agentes revisados |
| 2 — versión de Node | `[WARN] (entorno)` Node 24.20.0 contra el 24.21.0 de `.nvmrc`. **No cuenta para el baseline** y no la introdujo esta feature |
| 3 — `feature_list.json` | `[OK]` 6 features con estado válido (done=2, pending=2, blocked=1, in_review=1). **Una sola feature activa:** #6 |
| 3b — `needs_design` | `[OK]` todas clasificadas |
| 3c — trazabilidad criterio ↔ test | `[OK]` verificada en disco |
| 3d — evidencia RED | `[OK]` 2 features `tdd:true` revisadas |
| 3e — TDD obligatorio | `[OK]` |
| 4 — higiene | `[OK]` 42 archivos de producción sin código de depuración; 20 archivos de prueba sin `.only` ni deshabilitados |
| **5 — build (`pnpm run build`)** | **`[ERR]`** — ver abajo |
| 5b — typecheck | `[OK]` |
| 5c — lint | `[OK]` lint limpio en 67 archivos (0 errores, 0 advertencias) |
| 6 — pruebas | `[OK]` 246/246, 0 suites rotas |
| 6b — cobertura mínima | `[OK]` cobertura sobre el mínimo |
| baseline | `[BASELINE] 0 advertencias de deuda == baseline 0` |

**Confirmado: el CHECK 5 es el único error, y no hay ninguno escondido detrás.** La causa literal que
imprime el propio check es `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` sobre `better-auth@1.7.4` y sus 7
paquetes hermanos (publicados el 2026-09-10 11:33 UTC, dentro del corte de `minimumReleaseAge`): pnpm
12 valida el lockfile **antes** de correr el script, así que `pnpm run build` muere sin llegar a
compilar. **No es un error de compilación.** El gate se ejecutó sin parchear y
`scripts/harness/verify.mjs` está intacto.

### Las herramientas, corridas directo (lo que el gate encadena)

| Qué | Comando exacto | Resultado medido por el revisor |
|---|---|---|
| Pruebas + cobertura | `node --experimental-vm-modules node_modules/jest/bin/jest.js --coverage` | **246/246 tests, 19/19 suites en verde** |
| Typecheck `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | **exit 0** |
| Typecheck `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | **exit 0** |
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | **exit 0** |
| Compilación | `node_modules/.bin/nest build` | **exit 0** — es exactamente el comando que el CHECK 5 envuelve |

### Advertencias de deuda contra el baseline

**0 == baseline 0**, leído de `docs/verifications.md` §4 (tabla de la línea base vigente). **Ninguna
advertencia nueva.** La única advertencia de la corrida es de **entorno** (parche de Node), que §4
excluye del conteo de forma explícita.

`[INFO] TODO/FIXME en src/ (1): src/config/env.validation.ts:4` es **preexistente y un falso
positivo**: la palabra "TODO" aparece en prosa en español ("se valida TODO al arrancar"), no es un
pendiente sin contexto. No la introdujo esta feature.

### Cobertura contra el piso, y el trinquete

| Métrica | Piso anterior | **Piso nuevo** | Medido por el revisor | Holgura sobre el piso nuevo |
|---|---|---|---|---|
| Líneas | 80 | **83** | **86.91 %** (724/833) | +3.91 |
| Sentencias | 80 | **82** | **86.05 %** (796/925) | +4.05 |
| Funciones | 71 | **73** | **76.66 %** (138/180) | +3.66 |
| Ramas | 62 | **65** | **68.62 %** (315/459) | +3.62 |

- **Los dos lados coinciden:** `feature_list.json → rules.cobertura_minima` dice 83/82/73/65 y
  `docs/verifications.md` §4 dice 83/82/73/65, con su renglón del 2026-09-11 en el histórico.
- **Ningún piso bajó:** las cuatro métricas subieron (80→83, 80→82, 71→73, 62→65).
- **La medición lo respalda:** la cobertura que yo medí es idéntica a la declarada y queda por encima
  del piso nuevo en las cuatro métricas.
- El trinquete se aplicó **en la misma pasada**, como exige §4 (holgura ≥ 5 puntos en las cuatro:
  6.91 / 6.05 / 5.66 / 6.62 contra el piso anterior). Con el piso nuevo la holgura queda por debajo de
  5 puntos, así que no vuelve a dispararse.

### ⚠️ El Nivel A formal **NO** está corrido

`pnpm run harness:verify` **no se ha ejecutado con éxito** y el gate está en `[FAIL]`. Lo que hay es
cada herramienta corrida por separado en verde más el gate en `[OK]` en todos sus checks menos el 5.
**Eso no sustituye la corrida formal** y este veredicto no la da por cumplida. El implementer lo
declara así de claro en su documento, y coincido.

---

## 2. Disciplina TDD

### Evidencia RED — presente y creíble

`red_modo: nuevo`, correcto: no existía `TariffExportService`, ni `exportar` en el controlador, ni la
distinción de modo al deduplicar, ni la guarda de `headersSent`.

**Menciona los cuatro archivos de la batería**, los cuatro como `FAIL`:
`src/tariffs/tariff-export.spec.ts`, `src/tariffs/tariffs.controller.spec.ts`,
`src/tariffs/tariff-import.service.spec.ts`, `src/common/filters/http-exception.filter.spec.ts`.

**El fondo: las 25 que debían fallar, fallaron por el motivo correcto.** Revisé una por una que el
rojo fuera el del criterio y no un tropiezo de compilación accidental:

| Test | Motivo del rojo en la evidencia | ¿Es el criterio? |
|---|---|---|
| T20 | `Expected: ["admin"] / Received: undefined` — el decorador no estaba puesto | **Sí** |
| T21 | `"export"` no aparece en la lista de rutas declaradas | **Sí** |
| T22 | `Expected: 2 / Received: 1` — el importador conservaba **sólo el primer sinónimo** | **Sí**, y es el rojo más valioso: el comportamiento era el contrario |
| T23 | motivo `"El codigo esta repetido..."` en vez de `"El sinonimo esta repetido..."` | **Sí** — rechazaba, pero por la llave equivocada |
| T26 | leyó `"Cafe, incluso tostado"` (la hoja `Aranceles`) en vez del sinónimo | **Sí** — el agujero caro, en vivo |
| T29 | `expect(jest.fn()).not.toHaveBeenCalled()` … `Received: 1: 500` — el filtro intentaba `status().json()` | **Sí** |
| T1–T19 | `Cannot find module './tariff-export.service'` + 9 errores `TS2307/TS2339/TS2724/TS2554` (`prepararAlcance`, `escribir`, `exportar`, `ExportarArancelesDto` no existen) | **Sí** — "el método no existe" es el rojo legítimo de un módulo nuevo |

Los nueve errores de `tsc` caen **todos dentro de los archivos del `tdd_contract`**; ninguno fuera.
Eso descarta que el rojo fuera un error de compilación accidental arrastrado de otra parte.

**Aritmética que cuadra:** `tariff-export.spec.ts` tiene **19** `it()` en disco (los conté), que en
RED no arrancaron; más 6 fallos nominales = **25 en rojo**. Más las 4 guardas de regresión = **29**.

**Las cuatro que nacen en verde (T24, T25, T27, T28).** Kevin aprobó la batería así, sin exigir
mutación, y la justificación escrita **se sostiene**: las dos correcciones al importador aflojan o
cambian comportamiento existente, y esas cuatro son exactamente las que fijan **lo que no debe
moverse** — que el modo `tariffs` siga rechazando el código repetido (T24), que el archivo de una sola
hoja de siempre se siga leyendo igual (T27), que la hoja `Aranceles` del libro nuevo entre por
`/import` (T25) y que reimportar actualice sin crear (T28). Sin ellas, una corrección de más habría
sido una regresión silenciosa sobre `POST /api/tariffs/import`, que es el endpoint con el que hoy se
mantiene el catálogo. Nacer en verde es su razón de ser, no un descuido.

### Trazabilidad — verificada en disco, una por una

**29/29 entradas de Nivel A del `tdd_contract` existen con su texto exacto** en el archivo declarado
(lo verifiqué programáticamente contra `feature_list.json`, además del CHECK 3c: **0 faltantes**). Los
29 `it()` conservan el texto de la tabla §5 del diseño, sin una coma de diferencia. Las 5 entradas de
Nivel B están declaradas y apuntan a `progress/impl_exportacion_a_excel.md`.

### T15 — modificada después de la puerta humana

Cambio autorizado por Kevin el 2026-09-11 (opción A). Verificado en
`src/tariffs/tariff-export.spec.ts:648`:

- **El nombre del `it()` NO cambió:** `escribe en la respuesta y no devuelve cuerpo, para que el
  ResponseInterceptor no lo envuelva`. Idéntico al del diseño §5 y al del `tdd_contract`.
- **El `tdd_contract` sigue casando:** el CHECK 3c lo encuentra en disco y mi verificación
  independiente también.
- **La aserción prueba lo mismo:** `await expect(controlador.exportar(...)).resolves.toBeUndefined()`
  más `expect(exportador.escribir).toHaveBeenCalledWith(ALCANCE_COMPLETO, res)`. Afirma exactamente lo
  de antes —que el handler resuelve a `undefined`, o sea que **no devuelve cuerpo**— y encima añade que
  escribe por `res`. Con `passthrough: true` en el `@Res()`, o con un handler que devolviera algo, cae
  igual que la forma anterior. `.resolves` es además el precedente del propio archivo (T18 lo usa).
- **No se tocó nada más:** ni las otras 28 pruebas, ni `eslint.config.mjs`, ni el código de producción
  por este motivo (lo confirmé leyendo el archivo y el diff).

### Los tests prueban resultado, no ausencia de excepción

Revisé las aserciones, no sólo los nombres. Ninguna es un `expect` débil colgado de un nombre correcto:

- T11 afirma que el parámetro de la segunda página **es el código de la última fila de la primera** y
  que el SQL no dice `offset`. Una implementación con `OFFSET` no pasa.
- T12 marca las filas ya entregadas y afirma que el texto de la marca **no** aparece en el archivo: si
  el servicio hubiera acumulado las páginas para escribirlas al final, saldría con la marca. Es
  determinista, no depende del recolector de basura.
- T14 cuenta que **las dos** consultas de páginas de aranceles ocurren antes de la primera de
  sinónimos: detecta justo la implementación que intercala las hojas.
- T18 afirma `destroy` llamado con un `Error` **y** `end` no llamado.
- T19 afirma que el texto sensible de las filas **no** aparece en ninguna llamada al logger.
- T22/T23/T24 afirman el conteo **y** el arreglo de `rechazados` con su fila y su motivo literal.
- T29 afirma que `status` **no** se llamó, que `destroy` sí, y que el log quedó.

**Mocks tipados:** `jest.Mocked<Pick<…>>` en los cuatro specs (`ExportadorMock`, `LoggerMock`,
`ServicioMock`, `ImportadorMock`). Sin `any`, sin `as jest.Mock`. Las conversiones de dependencia viven
dentro de `comoDependencia<T>()` — es el acoplamiento **#14** atendido de verdad: una aserción en línea
la borraría `eslint --fix` en el siguiente guardado.

**Sin `eslint-disable` nuevos** en ninguno de los archivos tocados (verificado por grep). Lint en 0
hallazgos, sin `--fix`.

### Mocks donde el criterio exige realidad

Bien resuelto: lo que depende de PostgreSQL, de la cadena real de Express o de los guards **no se
simuló**, se mandó a Nivel B (B11–B13) y se dejó escrito. T20 declara explícitamente en su comentario
que sólo prueba que el decorador está puesto.

### Refactor con la batería en verde

Documentado (§Refactor aplicado con la batería en verde) y coherente con el código que leí:
`hojaDelModo`, `claveDeDuplicado`, `HOJA_DEL_MODO`, `MOTIVO_REPETIDO`, `escribirAranceles` /
`escribirSinonimos`, las tres constantes de SQL y `MIME_XLSX`.

---

## 3. Hallazgos por criterio

| Criterio de `acceptance` | Qué lo cubre | Verificado |
|---|---|---|
| **1 — "Se puede exportar el árbol completo o una rama, con los sinónimos de cada arancel."** | T1–T5, T15, T16, T20, T21 (Nivel A) + B12, B13, B15 (Nivel B declarado) | **OK.** T1 afirma el libro completo y que el parámetro de rama viaja `null`; T2 que la rama se acota **sobre los dígitos** (`'3401%'`) y que `34.01` trae a `3401.10.00`; T3 el 404 en la fase 1; T4 el orden de las hojas; T5 que cada sinónimo lleva el código de su dueño |
| **2 — "El archivo exportado se puede volver a importar sin perder ni duplicar nada."** | T6–T10, T17–T19, T22–T29 (Nivel A) + **B11** (Nivel B, es el criterio entero) | **OK en Nivel A.** T6/T7 fijan los encabezados contra la fila real del libro y que ninguna columna se llame `arancel`/`partida`/`nombre`/`termino`; T8 que `null` sale celda vacía y `0.00` sale `0`; T9 que no salen `id`, `parentId` ni `created_by`; T10 relee el archivo con `libro.xlsx.load`, la misma API del importador. **La ida y vuelta real sigue siendo B11 y no está corrida** |
| **3 — "La exportación no carga los 11,306 registros en memoria de golpe."** | T11–T14 (Nivel A) + **B14** (Nivel B) | **OK con salvedad declarada.** El keyset, el "escribe y suelta" y la consulta única por página están probados. El propio implementer deja escrito —y lo confirmé en `tariff-export.service.ts:256,286` — que la primera pasada acumula un índice de `{id, code, description}` por arancel del alcance (≈11,306 entradas con los datos de hoy) para la hoja de sinónimos, y que **eso no es una cota constante**. Está dicho sin adornos y **B14 es la medición que lo cierra**. No es una desviación silenciosa: está en §Decisiones de implementación 3 y en §Desviaciones |

**Ningún criterio en `pendiente`.** Los tres tienen respaldo de Nivel A verificado y su Nivel B
declarado.

### Las tres decisiones de negocio de Kevin — implementadas como se autorizaron

**(1) Rol de administrador en el endpoint.** `src/tariffs/tariffs.controller.ts:136` —
`@Get('export')` + `@Roles(UserRole.Admin)`, declarado **antes** de `@Get(':id')` (verificado en el
archivo y por T21). Reutiliza el `@UseGuards(SessionGuard, RolesGuard)` del controlador, en ese orden,
sin declarar ningún guard nuevo (acoplamientos #17/#18). `@Query(new
ZodValidationPipe(exportarArancelesSchema))` presente — no hay pipe global y sin él entraría cualquier
cosa (#9). **No** declara `@ApiBearerAuth`. El controller **no arma su propio envoltorio**.

**(2) Las dos correcciones a `tariff-import.service.ts`.** Acotadas a lo autorizado, ni una línea más:

- Dedupe por modo: `claveDeDuplicado` (`src/tariffs/tariff-import.service.ts:85-94`) devuelve `code` en
  `tariffs` y `` `${code}|${description}` `` en `synonyms`. El separador `|` no puede aparecer en un
  código (sólo dígitos y puntos), así que no hay colisión de parejas. El motivo del rechazo sale de
  `MOTIVO_REPETIDO`, tabla por modo: la llave y el texto no se pueden separar.
- Selección de hoja: `hojaDelModo` (`src/tariffs/tariff-import.service.ts:69-74`) hace
  `libro.getWorksheet('Aranceles' | 'Sinonimos') ?? libro.worksheets[0]`. **La caída a `worksheets[0]`
  es la que conserva la compatibilidad hacia atrás completa** (T27).
- El resto del método es el de antes; el único otro cambio es que `limpiarDescripcion(...)` se calcula
  una línea antes para poder formar la llave. En modo `tariffs` el comportamiento es **idéntico** al
  anterior, y T24 lo fija.

**(3) La guarda de `headersSent` en `HttpExceptionFilter`.** `src/common/filters/http-exception.filter.ts:69-72`.
La revisé con lupa porque es `src/common/**` y toca ~15 endpoints:

- **Es aditiva.** Es un bloque `if (response.headersSent) { response.destroy(); return; }` insertado
  **entre** el `logger.error` y el `response.status(statusCode).json(body)` que ya existían. Ninguna
  línea anterior se movió ni se modificó.
- **No altera ningún camino que hoy funcione.** Con `headersSent === false` —el caso de todos los
  endpoints que responden JSON— el flujo cae exactamente en el mismo `status().json()` de siempre. La
  rama nueva sólo se ejerce donde hoy el filtro **revienta por dentro** (`ERR_HTTP_HEADERS_SENT`).
- **El log va ANTES de la guarda**, así que un fallo a media escritura no se pierde sin rastro.
- Las **nueve** pruebas que ya existían del filtro no cambiaron: `crearHost` dejó `headersSent` en
  `false` por omisión. Siguen en verde (19/19 suites).
- No se modificó `response.interceptor.ts`: la exclusión del envoltorio se hace con `@Res()` sin
  `passthrough`, no tocando nada compartido.

### La entidad no sale por la API, y nada sensible va a los logs (acoplamiento #19)

- **Enumeración, no exclusión.** Las columnas se escriben una por una:
  `['code','description','dai','level','parentCode','externalReference','isActive']` y
  `['code','description','tariffDescription','isActive']` (`tariff-export.service.ts:243-252, 310`).
  **No salen** `id`, `parent_id`, `created_by` ni las marcas de auditoría — T9 lo fija contra la fila
  de encabezado real del libro, no contra una constante del código de producción.
- **El log del fallo no vuelca nada.** `tariff-export.service.ts:209-212` registra únicamente la rama
  (el prefijo de dígitos), el `kind` y `error.message`. **Ni filas, ni descripciones, ni el contenido
  del archivo.** T19 lo comprueba con un texto sensible sembrado en los datos.
- Ni el código nuevo, ni los specs, ni los documentos de `progress/` traen hashes, secretos ni cadenas
  de conexión (verificado por grep sobre los archivos tocados).

### Higiene

Sin `console.log`, sin `.only`, sin `xit`/`.skip`, sin `eslint-disable`, sin TODOs nuevos en ninguno de
los diez archivos tocados (grep + CHECK 4 en `[OK]`). `sql/001-esquema.sql` **no se tocó** y el
documento lo dice de forma explícita: no hay columna, índice, restricción ni enum nuevo, así que **no**
hay que correr `pnpm run db:cargar -- --solo-esquema` ni reconstruir los índices GIN de trigramas — es
la respuesta que `CHECKPOINTS.MD` exige, y está dada. Nada de `auth.config.ts`, `bcrypt`, columnas
`auth_*` ni `normalizarPrefijoBcrypt`. Ningún `update`/`delete` con criterio que pueda quedar vacío
(#13): el prefijo de la rama viaja **siempre** como parámetro, `null` cuando no hay rama, y la primera
página usa `code > ''`.

### Apego al diseño

Contratos idénticos a los del diseño (ruta, verbo, esquema de la consulta, cabeceras, firmas de
`prepararAlcance` / `escribir`, nombres de hoja, patrón del nombre de archivo). Las **cinco
desviaciones** están documentadas con su motivo en §Desviaciones (RED y GREEN) y **ninguna es
silenciosa**; la única con consecuencia real —el índice de la segunda pasada— viene con su costo
escrito y su Nivel B asignado.

### Observaciones (no bloquean, quedan de constancia)

- **O1 — `docs/verifications.md:124`:** el encabezado de §4 sigue diciendo *"Medida el 2026-09-10, al
  cerrar la base del producto (feature #1)"* mientras la tabla de abajo ya trae la medición del
  2026-09-11 de la feature #6. Los **números** están bien y coinciden con `feature_list.json`; lo que
  quedó sin actualizar es la leyenda de la fecha. Higiene documental (`CHECKPOINTS.MD` §Higiene y
  cierre).
- **O2 — `progress/current.md:6`** dice *Estado: `green`* y `feature_list.json` dice `in_review`.
  Desincronización menor entre los dos archivos de estado.
- **O3 — La forma del rojo de T1–T19.** La suite nunca corrió (módulo inexistente), así que esas 19
  aserciones **no se vieron fallar una por una**: lo que se vio fue que la API no existía (módulo +
  9 errores de `tsc` dentro de la batería). Es la forma legítima y esperada del rojo en `red_modo:
  nuevo` sobre un archivo nuevo, y el CHECK 3d la acepta; lo dejo dicho para que nadie lea "25 tests
  vistos en rojo" donde hubo "19 tests que no pudieron ni cargarse porque el código no existía".
- **O4 — Agujero residual de la caída autorizada** (`src/tariffs/tariff-import.service.ts:73`): un
  libro cuya **única** hoja se llame `Sinonimos` —que es lo que produce `GET /tariffs/export?kind=synonyms`—
  subido a `POST /api/tariffs/import` no encuentra la hoja `Aranceles`, cae a `worksheets[0]` y **da de
  alta los sinónimos como aranceles**: el espejo del defecto que la corrección (b) cerró en la otra
  dirección. **No es una desviación:** la caída a `worksheets[0]` es exactamente lo que Kevin autorizó,
  y quitarla rompería la compatibilidad hacia atrás que T27 protege. La mitigación natural —no caer
  cuando el libro sí trae la hoja **del otro modo**— es material para una feature propia. Lo registro
  para el backlog, no contra esta entrega.
- **O5 — Responsable de B11–B13.** `CHECKPOINTS.MD` §Nivel B pide el caso ejecutado *"o asignado a una
  persona"*. B14–B16 quedan asignadas a Kevin; B11–B13 quedan a *"quien tenga Docker disponible"*, que
  no es una persona. Conviene ponerle nombre antes de cerrar.
- **O6 — Todo el trabajo está sin commitear.** `git diff develop...HEAD` está vacío: no hay commits en
  `feature/exportacion-a-excel` y los 17 archivos viven en el árbol de trabajo. No incumple ningún
  CHECK, pero el leader debe saberlo antes de cerrar.
- **O7 — `tariff-export.service.ts:209`** incluye `error.message` en el log. En el camino de
  exportación sólo hay `SELECT`, así que el mensaje del driver no puede citar el valor de una fila
  (acoplamiento #8); con otro tipo de consulta en el futuro sí podría. Riesgo bajo y va únicamente al
  log, como el resto del repo.

---

## 4. Nivel B

**¿Declarado? SÍ.** `progress/impl_exportacion_a_excel.md` §*Prueba de Nivel B — DECLARADA* enumera
**B11 a B16** con qué comprobar, cómo, contra qué base y su estado. Cinco de ellas están además en el
`tdd_contract` (B11–B15). Se dice explícitamente que **nunca** se apunta a la base con datos reales.

**¿Ejecutado? NO. Ninguna de las seis.**

| | Qué | Estado real |
|---|---|---|
| B11 | Ida y vuelta completa contra PostgreSQL real — **es el criterio 2 entero** | **Escrita** en `test/app.e2e-spec.ts` (bloque `B11-B13`), **no ejecutada**: exige Docker y `pnpm` |
| B12 | Los dos primeros bytes del cuerpo son `PK`, sin envoltorio, en la cadena real de Express | **Escrita**, no ejecutada |
| B13 | 403 para un `client` en la cadena real de guards | **Escrita**, no ejecutada |
| B14 | Memoria acotada con los 11,306 reales — **es la que cierra el criterio 3** | Pendiente, manual |
| B15 | El `.xlsx` abre en Excel/LibreOffice sin aviso de archivo dañado | Pendiente, manual |
| B16 | El front recibe el nombre de archivo (`exposedHeaders`) | Pendiente, coordinado con `arancode-web` |

Verifiqué que el bloque `B11-B13` **existe en disco** en `test/app.e2e-spec.ts:292-385`, que compila
(`tsc --noEmit -p test/tsconfig.json` exit 0) y que pasa el lint. Las tres pruebas afirman lo que
prometen: `expect(respuesta.status).toBe(403)`, la firma `PK` del zip más el `Content-Type` y un
`Content-Disposition` sólo ASCII, y los conteos de `tariffs`/`synonyms` antes y después con
`arancelesCreados`/`sinonimosCreados` en 0. **Pero nada de eso se ha corrido**, y no puedo darlo por
comprobado.

`CHECKPOINTS.MD` da por cumplida esta casilla con la prueba *declarada* y asignada. Lo está — con la
salvedad de O5. Lo que **no** se puede afirmar es que el criterio 2 esté demostrado: B11 es el criterio
2 entero y sigue sin ejecutarse.

---

## 5. Veredicto

# APROBADO — con dos condiciones de cierre que NO están cumplidas hoy

**La sustancia está bien.** Lo verifiqué por mí mismo, no por lo que dice el implementer: 246/246
pruebas en verde, typecheck limpio en `src/` y en `test/`, lint en 0 hallazgos, `nest build` en exit 0,
cobertura 86.91 / 86.05 / 76.66 / 68.62 por encima del piso nuevo en las cuatro métricas, baseline de
deuda en 0 == 0, trazabilidad 29/29 verificada en disco, evidencia RED creíble y con el rojo del tipo
correcto, las tres decisiones de Kevin implementadas **exactamente** como se autorizaron y sin pasarse
de alcance, la guarda del filtro estrictamente aditiva, la entidad sin salir por la API y ningún dato
de negocio en los logs. **No encontré ningún defecto que devolver al implementer.**

**Por eso mismo, esto es una aprobación de la sustancia y no un permiso para marcar `done`.**
`CHECKPOINTS.MD` es inequívoco: *"El gate termina en `[OK]` (exit 0). **Nunca se cierra una feature con
`[FAIL]`**"*. El gate está en `[FAIL]`. **La feature NO se puede marcar `done` hoy.** Queda
condicionada a:

1. **Correr `pnpm run harness:verify` y que termine en `[OK]`** (exit 0), en cuanto se levante el
   bloqueo de pnpm (~11:36 UTC de hoy). **El Nivel A formal NO está corrido.** Correr las herramientas
   por separado no es el Nivel A: es evidencia de que el Nivel A debería pasar. Hasta que el gate lo
   confirme de punta a punta, la casilla sigue abierta. **No se parchea `verify.mjs`, no se toca
   `pnpm-workspace.yaml`, `.npmrc` ni `pnpm-lock.yaml`, y no se reintroduce `minimumReleaseAgeExclude`**
   (`docs/verifications.md` §6.7 lo prohíbe).
2. **Ejecutar el Nivel B.** **B11–B16 están declaradas y NO ejecutadas**; B11–B13 están escritas en
   `test/app.e2e-spec.ts` y sin correr (exigen Docker). **B11 es el criterio 2 entero y B14 es la que
   cierra el criterio 3** — con el índice de la segunda pasada que el propio implementer dejó anotado
   como la duda honesta de la feature. Comando: `pnpm run test:e2e:docker`, contra el PostgreSQL
   desechable de `compose.yaml`, **nunca contra la base con datos reales**. Antes de correrlas, ponerle
   nombre al responsable de B11–B13 (O5).

Si la corrida formal del gate saliera en `[OK]` sin cambios de código, y el Nivel B pasara, esta
aprobación se sostiene tal cual y no hace falta re-revisión. Si cualquiera de las dos destapara algo,
la feature regresa a `green` con hallazgos y esto se vuelve a mirar.

**La decisión de cerrar a `done` es del leader, no mía.** Lo que este veredicto aporta es que la
sustancia no es lo que lo está deteniendo: lo que falta son dos corridas, y ninguna se puede sustituir
por lo que ya se corrió.

### Sugerido para el leader (no son correcciones exigidas)

- Actualizar la leyenda de la fecha en `docs/verifications.md:124` (O1) y alinear
  `progress/current.md:6` con el estado real (O2).
- Asignarle una persona a B11–B13 (O5).
- Registrar O4 —la caída a `worksheets[0]` con un libro de una sola hoja `Sinonimos`— como candidata a
  feature propia. No es un defecto de esta entrega: es la consecuencia conocida de la compatibilidad
  hacia atrás que Kevin autorizó.

---

## 6. Re-revisión

Al cerrar esta primera pasada no la había. **Sí la hubo después:** cambió código de producción —la
corrección del orden de rutas que destapó el Nivel B— y la re-revisión de ese delta está en la
**sección 7**, más abajo. Todo lo de arriba queda como está, sin editar: es el registro de lo que se
revisó antes del cambio.

---
---

# 7. Segunda pasada — re-revisión del delta (2026-09-11)

**Nada de arriba se borra.** La primera pasada queda tal cual: es el registro de lo que se revisó y
aprobó antes de que cambiara código de producción. Esta sección revisa **sólo el delta** y dice si
invalida algo de lo anterior. **No lo invalida.**

**Por qué existe esta pasada.** El leader corrió el Nivel B que yo había dejado como condición 2 —y
resultó alcanzable: `node scripts/e2e-docker.mjs` no pasa por pnpm (usa `process.execPath` por dentro,
lo verifiqué en `scripts/e2e-docker.mjs:36-71`) y sólo necesita Docker para PostgreSQL. Dio **15 de
16**, con **B11 en rojo**, y eso destapó un **defecto preexistente en producción**. Kevin autorizó
corregirlo dentro de esta feature, con prueba. Hubo, entonces, una vuelta RED→GREEN acotada.

**Nota que me corresponde hacer:** mi condición 2 estaba bien planteada pero mal calibrada en su
alcance — di por no alcanzable una corrida que sí lo era. Que el Nivel B se pudiera correr hoy es
exactamente lo que salvó a esta feature de cerrarse con un endpoint inalcanzable.

## 7.1 Qué cambió — el delta, acotado

| Archivo | Cambio |
|---|---|
| `src/tariffs/tariffs.controller.ts` | `@Post(':id/synonyms')` y `@Delete(':id/synonyms/:synonymId')` movidos **debajo** de los dos `@Post('import*')`, más un comentario de 14 líneas que explica por qué y nombra la prueba que lo fija |
| `src/tariffs/tariffs.controller.spec.ts` | **T30**: `las rutas de importacion se declaran antes de la ruta por id` |
| `feature_list.json` | Entrada T30 en el `tdd_contract` (`criterio: 2`, nivel A) |
| `docs/verifications.md` | §4: renglón nuevo del histórico. **Ningún piso movido** |
| `progress/impl_exportacion_a_excel.md` | Sección *Fase RED — correccion del orden de rutas* + tabla de Nivel B actualizada |
| `progress/current.md` | La vuelta acotada y sus resultados |

**Verifiqué que no se tocó nada más de producción.** `tariff-export.service.ts` sigue con sus 330
líneas idénticas; `http-exception.filter.ts` sigue con **1 solo hunk** (la guarda de `headersSent`, la
misma que aprobé); `main.ts`, `dto/tariff.dto.ts` y `tariffs.module.ts` con 1, 1 y 2 hunks, los mismos;
`tariff-import.service.ts` con sus 10 hunks, los mismos. `test/app.e2e-spec.ts` tampoco cambió.
**Todo lo que aprobé en la primera pasada sigue en pie y no hace falta volver a revisarlo.**

## 7.2 La evidencia RED de T30 es creíble — y la comprobé por aritmética, no de palabra

`red_modo: nuevo`, correcto: el orden de hoy era el equivocado, así que la prueba **falla en disco**
sin tocar producción. La evidencia literal que pegó el implementer dice:

```
● TariffsController - autorizacion declarada › las rutas de importacion se declaran antes de la ruta por id
  expect(received).toBeLessThan(expected)
  Expected: < 8
  Received:   10
```

**Reconstruí esos dos números desde `git show develop:src/tariffs/tariffs.controller.ts`** y cuadran
exactamente. El orden de declaración **antes** del arreglo, con `export` ya presente, era:

| # | ruta |
|---|---|
| 0 | `/` |
| 1 | `search` |
| 2 | `export` |
| 3 | `:id` |
| 4 | `:id/path` |
| 5 | `/` |
| 6 | `:id` |
| 7 | `:id` |
| **8** | **`:id/synonyms`** |
| 9 | `:id/synonyms/:synonymId` |
| **10** | **`import`** |
| 11 | `import/synonyms` |

`:id/synonyms` en la **posición 8**, `import` en la **10**: es literalmente `Expected: < 8 / Received:
10`. **El rojo es del tipo correcto** —el orden era el equivocado— y **no** un fallo accidental de
compilación: la suite cargó y corrió (`Tests: 1 failed, 24 passed, 25 total`), 24 pruebas del mismo
archivo siguieron en verde, y el único fallo es la aserción del criterio nuevo.

**Y hay una segunda mitad del rojo, la más valiosa:** el rojo de Nivel B que lo originó. La evidencia
cita `expected 201 "Created", got 400 "Bad Request"` en `test/app.e2e-spec.ts:376` — verifiqué que esa
línea es, en efecto, el `.expect(201)` de la petición a `POST /api/tariffs/import/synonyms` dentro de
B11. El cuerpo del 400 que el implementer capturó levantando la aplicación compilada
(`resource.errors: [{campo:"(cuerpo)", motivo:"Invalid input: expected object, received undefined"}]`)
sólo lo puede producir un `ZodValidationPipe`, y `importarSinonimos` **no tiene ningún `@Body`**: la
petición entraba por `agregarSinonimo`. El diagnóstico está cerrado por **ejecución**, no por lectura,
y el propio documento marca el matiz honesto de que zod falla en la raíz (`(cuerpo)`) y no en
`description`.

## 7.3 T30 afirma sobre los metadatos reales, y cae si alguien mueve el orden otra vez

`src/tariffs/tariffs.controller.spec.ts:181-192`. Usa `rutaDe` —el ayudante que ya existía— es decir
`Reflect.getMetadata(PATH_METADATA, …)` sobre `Object.getOwnPropertyNames(TariffsController.prototype)`:
**los metadatos reales de las rutas, en su orden de declaración**, exactamente como T21. No hay ninguna
constante del código de producción en la aserción, así que la prueba no se mueve con el defecto.

Revisé que cae ante las formas de romperlo:

- bajar `import/synonyms` debajo de `:id/synonyms` → cae la tercera aserción;
- bajar `import` → cae la segunda;
- subir `:id/synonyms` arriba de las dos → caen las dos;
- y si `:id/synonyms` desapareciera, `indexOf` devuelve `-1` y las comparaciones fallan igual.

**Fija las DOS rutas de importación, no sólo la que fallaba.** Es la decisión correcta: `import` a
secas se salva hoy nada más porque no existe ningún `@Post(':id')`, y el día que alguien lo agregue cae
con la misma. El comentario del controlador (`src/tariffs/tariffs.controller.ts:251-264`) dice eso
mismo y nombra la prueba por su texto, para que nadie los vuelva a bajar.

## 7.4 El reordenamiento no rompe ningún camino vigente

Ésta es la parte que revisé con más cuidado, porque mover rutas en un controlador con `@Roles`,
`@HttpCode` y un `ZodValidationPipe` por endpoint es justo donde se pierde algo sin que nada falle.

- **Es un movimiento puro, byte por byte.** Comparé los cuerpos de los siete manejadores contra
  `develop` (`importarAranceles`, `importarSinonimos`, `agregarSinonimo`, `eliminarSinonimo`, `crear`,
  `actualizar`, `eliminar`): **los siete idénticos**. Y el `git diff -U0` muestra que los bloques
  removidos arriba y añadidos abajo son **el mismo texto**: mismos decoradores
  (`@Post(':id/synonyms')`, `@Roles(UserRole.Admin)`, `@HttpCode(HttpStatus.CREATED)`, los cuatro
  `@Api*`), misma firma, mismo `@Body(new ZodValidationPipe(crearSinonimoSchema))`, mismo cuerpo. Lo
  único nuevo en el archivo es el comentario.
- **`crearSinonimoSchema` no se tocó** (`dto/tariff.dto.ts` sigue con su único hunk, el de la
  exportación).
- **Los dos `@Post('import*')` no se movieron:** siguen donde estaban. Lo que bajó fueron las dos rutas
  con parámetro. Es el cambio mínimo que resuelve el defecto.
- **`POST /api/tariffs/:id/synonyms` con un id real sigue resolviendo a `agregarSinonimo`**, y no
  depende de criterio: `import` e `import/synonyms` son segmentos **literales**, así que sólo capturan
  una petición cuyo segmento sea exactamente esa palabra. Un id de la base es un `bigint`; nunca es
  `'import'`. Ver sin embargo el hallazgo **H1** más abajo.
- **La autorización viajó intacta:** el bloque `it.each` de autorización declarada
  (`tariffs.controller.spec.ts:87-100`) exige `[admin]` en `agregarSinonimo`, `eliminarSinonimo`,
  `importarAranceles` e `importarSinonimos`, y sigue en verde. Ningún endpoint quedó abierto.
- **`@UseGuards(SessionGuard, RolesGuard)` y su orden** no se tocaron (acoplamientos #17/#18).
- **El orden que queda** lo verifiqué en disco: `/`(85) · `search`(104) · `export`(136) · `:id`(174) ·
  `:id/path`(182) · `/`(197) · `:id`(218) · `:id`(236) · `import`(265) · `import/synonyms`(293) ·
  `:id/synonyms`(319) · `:id/synonyms/:synonymId`(335). `search` y `export` siguen antes de `:id`, así
  que T21 y el criterio 1 no se tocaron.

## 7.5 T30 en el `tdd_contract` y la trazabilidad completa

- El `tdd_contract` de la feature #6 tiene ahora **30 entradas de Nivel A** y 5 de Nivel B.
- **Verifiqué las 30 en disco, una por una**, con su texto exacto en el archivo declarado:
  **0 faltantes**. T30 está registrada bajo `criterio: 2` —el criterio correcto: sin ese endpoint
  alcanzable, "se puede volver a importar sin perder ni duplicar nada" era inalcanzable— con una nota
  que explica el defecto y cita el rojo.
- El **CHECK 3c** del gate casa en disco y quedó en `[OK]`.
- **Ningún criterio en `pendiente`.** Reparto: criterio 1 → 9 A + 3 B; criterio 2 → 17 A + 1 B;
  criterio 3 → 4 A + 1 B.

## 7.6 Los números, remedidos por mí

Nada de esta tabla se tomó del documento del implementer:

| Qué | Comando exacto | Resultado que yo medí | Coincide con lo declarado |
|---|---|---|---|
| Pruebas + cobertura | `node --experimental-vm-modules node_modules/jest/bin/jest.js --coverage` | **247/247, 19/19 suites** · **86.91 / 86.05 / 76.66 / 68.62** (724/833 · 796/925 · 138/180 · 315/459) | **Sí** |
| Typecheck `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | exit 0 | Sí |
| Typecheck `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | exit 0 | Sí |
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | exit 0 | Sí |
| Compilación | `node_modules/.bin/nest build` | exit 0 | Sí |
| **Nivel B** | **`node scripts/e2e-docker.mjs`** | **16/16 en verde, exit 0** | **Sí** |
| Gate | `node scripts/harness/verify.mjs` | `[FAIL]`, **1 error (CHECK 5) + 1 advertencia de entorno** | Sí |

**Cobertura contra el piso — ningún piso se movió.** Piso leído de `feature_list.json →
rules.cobertura_minima` y de `docs/verifications.md` §4 **en este momento**: **83 / 82 / 73 / 65** en
los dos lados, idénticos. Medido por mí: 86.91 / 86.05 / 76.66 / 68.62 → holgura **+3.91 / +4.05 /
+3.66 / +3.62**, por encima del piso en las cuatro y **por debajo de los 5 puntos** que §4 fija como
disparador, así que el trinquete correctamente **no** se volvió a disparar. **Ningún piso bajó**, y el
renglón nuevo del histórico lo dice con esas mismas cifras. Que la cobertura no se moviera es
coherente: T30 afirma sobre metadatos de código ya cubierto y el arreglo no agrega ni quita una línea
ejecutable.

**Advertencias de deuda: 0 == baseline 0**, leído de `docs/verifications.md` §4 y confirmado por el
gate (`[BASELINE] 0 advertencias de deuda == baseline 0`). **Ninguna nueva.** La única advertencia
sigue siendo de **entorno** (Node 24.20.0 contra el 24.21.0 de `.nvmrc`), preexistente.

**El gate: `[FAIL]` con un solo error, y sigue siendo el CHECK 5.** Lo corrí yo. Checks 1, 1b, 3, 3b,
3c, 3d, 3e, 4, 5b, 5c, 6 y 6b en `[OK]`. El `[ERR]` es el build por la política `minimumReleaseAge` de
pnpm, no por el código: `nest build` da exit 0. `scripts/harness/verify.mjs` **no fue parcheado** (no
aparece como modificado en `git status`), y `pnpm-workspace.yaml`, `.npmrc` y `pnpm-lock.yaml` siguen
intactos: **no se reintrodujo `minimumReleaseAgeExclude`**.

## 7.7 El Nivel B — corrido por mí, y la base quedó apagada

`node scripts/e2e-docker.mjs`, ejecutado por el revisor: **16/16 en verde, exit 0**, contra el
PostgreSQL 17 **desechable** de `compose.yaml` (nace vacío, la suite siembra y borra con su prefijo).
**Nunca se apuntó a una base con datos reales.**

- **En el log de la corrida ya NO aparece** `POST /api/tariffs/import/synonyms -> 400: Validacion
  fallida`. El defecto está cerrado **por ejecución**, que es la única forma de cerrarlo: el orden de
  declaración sólo importa cuando lo resuelve el enrutador real, y por eso ningún test con mocks lo vio
  en su momento.
- **B13 se ve en el log:** `GET /api/tariffs/export -> 403: Tu rol no tiene permiso para esta
  operacion`. El rol se hace cumplir en la cadena real de guards, no sólo en el decorador.
- **La base se apagó:** el script corrió `docker compose down -v` y lo verifiqué después —
  `docker ps -a --filter name=arancode` devuelve **0 contenedores** y no quedó ningún volumen.

**El documento dice la verdad sobre el estado del Nivel B.** La tabla *Nivel B — estado ACTUALIZADO*
marca **B11, B12 y B13 como EJECUTADAS el 2026-09-11 y en verde**, y **B14, B15 y B16 como
PENDIENTES**, sin declararlas cumplidas. Más aún: explica **por qué** esta corrida no cubre B14 (la
base desechable nace vacía y la suite siembra unas pocas filas, así que no hay 11,306 aranceles que
medir) y deja dicho que **B14 es la que cierra el criterio 3**. Eso es exactamente lo que yo habría
exigido; no hay nada que corregir aquí.

## 7.8 Higiene del delta

Sin `console.log`, `.only`, `xit`/`.skip`, `eslint-disable` ni TODOs nuevos en los dos archivos
tocados. CHECK 4 en `[OK]`. Lint en 0 hallazgos. La observación **O1** de mi primera pasada quedó
**resuelta**: la leyenda de `docs/verifications.md` §4 ahora dice *"Medida el 2026-09-11, al cerrar la
exportación a Excel (feature #6)"*.

## 7.9 Hallazgos de esta segunda pasada

Ninguno bloquea. Ninguno exige trabajo del implementer antes de cerrar.

- **H1 — No hay ningún caso ejecutado de `POST /api/tariffs/:id/synonyms` con un id real.** La suite de
  Nivel B sólo siembra sinónimos por SQL (`test/app.e2e-spec.ts:357`) y ejercita `/import/synonyms`; el
  alta por la ruta con parámetro no se prueba ni en Nivel A (más allá de sus metadatos) ni en Nivel B.
  El reordenamiento **no puede** romperla —un segmento literal sólo captura su propia palabra y un id
  es un `bigint`— y verifiqué que el manejador es byte por byte el de `develop`, así que el riesgo es
  nulo por construcción. Pero es la misma clase de vacío que dejó `/import/synonyms` inalcanzable:
  **lo único que prueba el enrutamiento es el enrutador real**. Sugerido: una aserción en el bloque de
  Nivel B que cree un sinónimo por `POST /api/tariffs/<id real>/synonyms` y espere 201. Es material de
  una vuelta propia, no de ésta.
- **H2 — `docs/verifications.md` §4, renglón *Cobertura medida*:** dice *"(246 pruebas en 19 suites)"*
  cuando hoy son **247**. Los cuatro porcentajes están **correctos** y coinciden con mi medición; lo
  que quedó viejo es el conteo de pruebas. §4 es la única fuente de verdad y el `reviewer` la lee de
  ahí, así que conviene corregir el número.
- **H3 — `progress/current.md:41`** sigue diciendo *"29 criterios de Nivel A … más 5 de Nivel B"*
  cuando el `tdd_contract` tiene **30** de Nivel A. Las secciones nuevas del mismo documento sí dicen
  247/247 y T30; es sólo ese párrafo de resumen el que quedó atrás.
- **H4 — `progress/current.md:6` dice `green`** y `feature_list.json` dice `in_review`. Es la misma
  desincronización menor que anoté como O2, esperada mientras la re-revisión está en curso.
- Las observaciones **O3 a O7** de la primera pasada siguen vigentes tal cual. En particular **O4** (la
  caída a `worksheets[0]` con un libro de una sola hoja `Sinonimos`) y **O6** (todo el trabajo sigue
  sin commitear: `git diff develop...HEAD` vacío, con todo en el árbol de trabajo).

## 7.10 Veredicto de la segunda pasada

# APROBADO — y la condición 2 queda cumplida a medias

**El delta está bien y no invalida nada de la primera pasada.** El defecto que B11 destapó era
**preexistente y grave** —`POST /api/tariffs/import/synonyms` nunca fue alcanzable, así que el criterio
2 de `acceptance` era inalcanzable—, se corrigió con el cambio **mínimo** (dos métodos reordenados,
cero cambios de lógica, decoradores y esquema intactos), con su **fase RED propia y creíble** cuyos
números reconstruí desde `develop`, con una prueba que **afirma sobre los metadatos reales** y cae si
alguien deshace el orden, registrada en el `tdd_contract` con su texto exacto, y **verificada por
ejecución** contra PostgreSQL real. Los siete puntos que el leader pidió comprobar: **los siete
comprobados**.

Estado de mis dos condiciones de cierre:

1. **Nivel A formal — SIGUE ABIERTA.** `node scripts/harness/verify.mjs` sigue en `[FAIL]` por el
   CHECK 5 (`pnpm run build` contra la política de pnpm). **El Nivel A formal no está corrido** y esto
   no lo da por cumplido. Falta correr `pnpm run harness:verify` y que termine en `[OK]` cuando se
   levante el bloqueo (~11:36 UTC). El gate no se parchea.
2. **Nivel B — CUMPLIDA A MEDIAS, y es un avance real.** **B11, B12 y B13 están EJECUTADAS y en
   verde**, verificadas por mí (16/16). **B14, B15 y B16 siguen pendientes**, y **B14 es la que cierra
   el criterio 3** —la cota de memoria con los 11,306 reales, incluido el índice de la segunda pasada
   que el implementer dejó anotado como la duda honesta de la feature—. Hasta que B14 corra, el
   criterio 3 tiene respaldo de Nivel A pero **no** la medición que lo cierra.

**La feature NO se puede marcar `done` todavía:** `CHECKPOINTS.MD` no cierra nada con el gate en
`[FAIL]`, y B14 sigue sin correrse. **La decisión de cerrar es del leader, no mía.** Lo que este
veredicto aporta es que la sustancia —ahora con un endpoint que por primera vez es alcanzable de
verdad— no es lo que lo está deteniendo.

### Sugerido para el leader (no son correcciones exigidas)

- Corregir el conteo de pruebas de `docs/verifications.md` §4 (**H2**) y el párrafo de resumen de
  `progress/current.md:41` (**H3**).
- Correr **B14** en cuanto haya oportunidad: es la única que todavía deja un criterio sin cerrar.
- Anotar **H1** (un caso de Nivel B para `POST /api/tariffs/:id/synonyms`) y **O4** como candidatas a
  vuelta propia. Las dos son la misma lección que acabó de costar esta feature: lo que sólo existe en
  el enrutador real, sólo el enrutador real lo prueba.
