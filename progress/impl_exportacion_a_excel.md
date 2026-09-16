# Implementación — feature #6 `exportacion_a_excel`

> **Este documento tiene dos mitades.** La de arriba es la **fase RED** (2026-09-10) y queda tal cual:
> su *Evidencia RED* es la prueba de que la batería falló primero y no se reescribe. La **fase GREEN**
> (2026-09-11) se añade al final, a partir de *[Fase GREEN — el código](#fase-green--el-código)*.

**Fase:** RED (sólo tests). **`red_modo`: `nuevo`.** Nada de esto existe: `TariffExportService` no
está escrito, `TariffsController` no tiene `exportar`, el importador no distingue el modo al
deduplicar ni busca su hoja por nombre, y `HttpExceptionFilter` no mira `headersSent`.

**Diseño que se sigue:** [`progress/design_exportacion_a_excel.md`](design_exportacion_a_excel.md),
682 líneas. La batería es su §5 (T1–T29) y las *Notas de ejecución de la batería* de esa misma
sección se respetaron una por una.

**Decisiones de negocio ya tomadas por Kevin** (ya no son preguntas abiertas del §9 del diseño):

1. Exportar **exige rol de administrador** (`@Roles(UserRole.Admin)`).
2. Se autorizan **las dos correcciones al importador** de §4.5: (a) deduplicar por
   `(code, description)` en modo `synonyms` y sólo por `code` en modo `tariffs`; (b) cada modo busca
   su hoja por nombre con caída a `worksheets[0]`.
3. Se autoriza la **guarda de `headersSent`** en `HttpExceptionFilter` (§4.4.3, es D5). Por eso T29
   entra en la batería.
4. **Un solo libro con dos hojas**, `Aranceles` y `Sinonimos`.

Valores por omisión confirmados y respetados: `SIN-CODIGO-8685` se exporta tal cual; hojas sin
acento; `arancode-completo-<fecha>.xlsx` / `arancode-rama-<codigo>-<fecha>.xlsx`;
`externalReference` e `isActive` salen sólo como información y el importador los sigue ignorando; **no**
se toca el contrato de respuesta del importador (no hay `sinonimosSinCambio`); `main.ts` expone
`Content-Disposition` en `enableCors`.

**Puerta humana:** **cumplida el 2026-09-11.** Kevin aprobó la batería completa —las 29 pruebas de
Nivel A tal como están, incluidas las cuatro guardas de regresión que nacen en verde (T24, T25, T27,
T28)— y con esa aprobación arrancó la fase GREEN.

---

## Batería de tests

29 criterios de Nivel A en cuatro archivos, más 5 de Nivel B declarados. Todos los `it()` están
escritos con el texto **exacto** de la tabla del diseño §5 y registrados así en el `tdd_contract` de
`feature_list.json`.

| # | Criterio | `it()` | Archivo | Nivel |
|---|---|---|---|---|
| T1 | 1 | `exporta el arbol completo cuando la consulta no indica rama` | `src/tariffs/tariff-export.spec.ts` | A |
| T2 | 1 | `exporta solo la rama pedida, comparando sobre los digitos del codigo` | `src/tariffs/tariff-export.spec.ts` | A |
| T3 | 1 | `responde 404 si la rama pedida no existe, antes de escribir un solo byte` | `src/tariffs/tariff-export.spec.ts` | A |
| T4 | 1 | `el libro trae la hoja Aranceles y la hoja Sinonimos, en ese orden` | `src/tariffs/tariff-export.spec.ts` | A |
| T5 | 1 | `la hoja Sinonimos trae el codigo del arancel dueño de cada sinonimo` | `src/tariffs/tariff-export.spec.ts` | A |
| T6 | 2 | `la hoja Aranceles lleva los encabezados code, description y dai que el importador reconoce` | `src/tariffs/tariff-export.spec.ts` | A |
| T7 | 2 | `ninguna columna se llama arancel ni partida, que son alias del codigo` | `src/tariffs/tariff-export.spec.ts` | A |
| T8 | 2 | `un DAI ausente sale como celda vacia y no como cero` | `src/tariffs/tariff-export.spec.ts` | A |
| T9 | 2 | `no exporta id, parentId ni created_by` | `src/tariffs/tariff-export.spec.ts` | A |
| T10 | 2 | `el archivo generado se relee con la misma API que usa el importador` | `src/tariffs/tariff-export.spec.ts` | A |
| T11 | 3 | `pide los aranceles por paginas con keyset sobre el codigo, no con offset` | `src/tariffs/tariff-export.spec.ts` | A |
| T12 | 3 | `escribe y descarta cada pagina: nunca acumula mas de una en memoria` | `src/tariffs/tariff-export.spec.ts` | A |
| T13 | 3 | `trae los sinonimos de cada pagina en UNA consulta, no una por arancel` | `src/tariffs/tariff-export.spec.ts` | A |
| T14 | 3 | `cierra la hoja Aranceles antes de abrir la de Sinonimos` | `src/tariffs/tariff-export.spec.ts` | A |
| T15 | 1 | `escribe en la respuesta y no devuelve cuerpo, para que el ResponseInterceptor no lo envuelva` | `src/tariffs/tariff-export.spec.ts` | A |
| T16 | 1 | `declara el Content-Type de xlsx y un Content-Disposition de descarga sin acentos` | `src/tariffs/tariff-export.spec.ts` | A |
| T17 | 2 | `no fija Content-Length, para que un corte a media escritura se vea truncado` | `src/tariffs/tariff-export.spec.ts` | A |
| T18 | 2 | `un fallo a media escritura aborta la respuesta en vez de cerrar un archivo incompleto` | `src/tariffs/tariff-export.spec.ts` | A |
| T19 | 2 | `un fallo a media escritura se registra sin volcar filas al log` | `src/tariffs/tariff-export.spec.ts` | A |
| T20 | 1 | `el endpoint de exportacion exige rol de administrador` | `src/tariffs/tariffs.controller.spec.ts` | A |
| T21 | 1 | `la ruta export se declara antes de la ruta por id` | `src/tariffs/tariffs.controller.spec.ts` | A |
| T22 | 2 | `importa todos los sinonimos de un mismo arancel, no solo el primero` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T23 | 2 | `rechaza el mismo sinonimo repetido en el archivo, que es la restriccion real de la base` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T24 | 2 | `sigue rechazando el codigo repetido cuando lo que se importan son aranceles` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T25 | 2 | `la importacion de aranceles lee la hoja Aranceles del archivo exportado` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T26 | 2 | `la importacion de sinonimos lee la hoja Sinonimos y no la de aranceles` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T27 | 2 | `un archivo de una sola hoja se sigue leyendo igual que hasta hoy` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T28 | 2 | `reimportar el archivo exportado actualiza y no crea ningun arancel` | `src/tariffs/tariff-import.service.spec.ts` | A |
| T29 | 2 | `con las cabeceras ya enviadas registra y destruye la respuesta en vez de intentar escribir JSON` | `src/common/filters/http-exception.filter.spec.ts` | A |
| B11 | 2 | ida y vuelta completa contra PostgreSQL real | este documento | B |
| B12 | 1 | los dos primeros bytes del cuerpo son `PK` en la cadena real de Express | este documento | B |
| B13 | 1 | un `client` recibe 403 en la cadena real de guards | este documento | B |
| B14 | 3 | memoria acotada con los 11,306 aranceles reales | este documento | B |
| B15 | 1 | el `.xlsx` abre en Excel/LibreOffice sin aviso de archivo dañado | este documento | B |

### Cuatro tests nacen en verde, y está bien que así sea

T24, T25, T27 y T28 **pasan hoy** contra el código actual. No son un error del `red_modo`: son las
**guardas de regresión** de las dos correcciones al importador. La corrección (a) afloja la
deduplicación **sólo** en modo `synonyms` —T24 fija que el modo `tariffs` no se afloja con ella—, y la
(b) cambia la selección de hoja —T25 y T27 fijan que el archivo de una hoja de siempre y la hoja
`Aranceles` del libro nuevo se siguen leyendo igual—. Una corrección que rompiera cualquiera de las
cuatro sería una regresión silenciosa sobre `POST /api/tariffs/import`, que es el endpoint con el que
hoy se mantiene el catálogo. Las otras 25 fallan.

---

## Evidencia RED

Salida **literal** de Jest, con la batería escrita y **sin una sola línea de código de producción**.
Comando (el script `test` de `package.json`, invocado directo — ver *Verificaciones ejecutadas*):

```
node --experimental-vm-modules node_modules/jest/bin/jest.js
```

```
FAIL src/common/filters/http-exception.filter.spec.ts
  ● HttpExceptionFilter › con las cabeceras ya enviadas registra y destruye la respuesta en vez de intentar escribir JSON

    expect(jest.fn()).not.toHaveBeenCalled()

    Expected number of calls: 0
    Received number of calls: 1

    1: 500

      at Object.<anonymous> (common/filters/.../src/common/filters/http-exception.filter.spec.ts:180:24)

FAIL src/tariffs/tariff-export.spec.ts
  ● Test suite failed to run

    Cannot find module './tariff-export.service' from 'tariffs/tariff-export.spec.ts'

      at Resolver._throwModNotFoundError (../node_modules/.pnpm/jest-resolve@30.5.1/node_modules/jest-resolve/build/index.js:1031:11)
      at Object.<anonymous> (tariffs/.../src/tariffs/tariff-export.spec.ts:8:1)

FAIL src/tariffs/tariff-import.service.spec.ts
  ● TariffImportService - deduplicacion segun el modo › importa todos los sinonimos de un mismo arancel, no solo el primero

    expect(received).toBe(expected) // Object.is equality

    Expected: 2
    Received: 1

      at Object.<anonymous> (tariffs/.../src/tariffs/tariff-import.service.spec.ts:414:40)

  ● TariffImportService - deduplicacion segun el modo › rechaza el mismo sinonimo repetido en el archivo, que es la restriccion real de la base

    expect(received).toEqual(expected) // deep equality

    - Expected  - 1
    + Received  + 1

      Array [
        Object {
          "code": "0901.21.00.000",
          "fila": 3,
    -     "motivo": "El sinonimo esta repetido antes en el mismo archivo",
    +     "motivo": "El codigo esta repetido antes en el mismo archivo",
        },
      ]

      at Object.<anonymous> (tariffs/.../src/tariffs/tariff-import.service.spec.ts:446:34)

  ● TariffImportService - seleccion de hoja por nombre › la importacion de sinonimos lee la hoja Sinonimos y no la de aranceles

    expect(received).toEqual(expected) // deep equality

    - Expected  - 1
    + Received  + 1

      Array [
    -   "Cafe molido sin descafeinar",
    +   "Cafe, incluso tostado",
      ]

      at Object.<anonymous> (tariffs/.../src/tariffs/tariff-import.service.spec.ts:516:49)

FAIL src/tariffs/tariffs.controller.spec.ts (6.815 s)
  ● TariffsController - autorizacion declarada › el endpoint de exportacion exige rol de administrador

    expect(received).toEqual(expected) // deep equality

    Expected: ["admin"]
    Received: undefined

      at Object.<anonymous> (tariffs/.../src/tariffs/tariffs.controller.spec.ts:147:33)

  ● TariffsController - autorizacion declarada › la ruta export se declara antes de la ruta por id

    expect(received).toContain(expected) // indexOf

    Expected value: "export"
    Received array: ["/", "search", ":id", ":id/path", "/", ":id", ":id", ":id/synonyms", ":id/synonyms/:synonymId", "import", …]

      at Object.<anonymous> (tariffs/.../src/tariffs/tariffs.controller.spec.ts:161:19)

Test Suites: 4 failed, 15 passed, 19 total
Tests:       6 failed, 221 passed, 227 total
Snapshots:   0 total
Time:        7.959 s, estimated 8 s
Ran all test suites.
```

Los **cuatro archivos de la batería** aparecen como `FAIL`. Aquí sólo se ven **6 tests** fallando
porque `tariff-export.spec.ts` **ni siquiera arranca**: el módulo no existe, así que sus 19 `it()`
(T1–T19) se cuentan como una suite caída y no como 19 fallos. `ts-jest` corre en modo transpilación
(`isolatedModules: true` en `tsconfig.json`), así que **los errores de tipo no los reporta Jest sino
el compilador**. Esa es la otra mitad del rojo, y es la más dura: nada de esto existe todavía.

Salida literal de `node_modules/.bin/tsc --noEmit -p tsconfig.json`:

```
src/tariffs/tariff-export.spec.ts(7,15): error TS2724: '"./dto/tariff.dto"' has no exported member named 'ExportarArancelesDto'. Did you mean 'ListarArancelesDto'?
src/tariffs/tariff-export.spec.ts(12,8): error TS2307: Cannot find module './tariff-export.service' or its corresponding type declarations.
src/tariffs/tariff-export.spec.ts(394,5): error TS2554: Expected 2 arguments, but got 3.
src/tariffs/tariff-export.spec.ts(654,40): error TS2339: Property 'exportar' does not exist on type 'TariffsController'.
src/tariffs/tariff-export.spec.ts(671,23): error TS2339: Property 'exportar' does not exist on type 'TariffsController'.
src/tariffs/tariff-export.spec.ts(693,23): error TS2339: Property 'exportar' does not exist on type 'TariffsController'.
src/tariffs/tariffs.controller.spec.ts(8,42): error TS2307: Cannot find module './tariff-export.service' or its corresponding type declarations.
src/tariffs/tariffs.controller.spec.ts(147,20): error TS2345: Argument of type '"exportar"' is not assignable to parameter of type 'keyof TariffsController'.
src/tariffs/tariffs.controller.spec.ts(196,7): error TS2554: Expected 2 arguments, but got 3.
```

**Los nueve errores caen dentro de los archivos del `tdd_contract`.** Ninguno fuera. Es el rojo del
tipo correcto: los métodos no existen (`prepararAlcance`, `escribir`, `exportar`), el contrato de la
consulta no existe (`ExportarArancelesDto`), el proveedor nuevo no está en el constructor del
controlador, y los decoradores no están puestos.

---

## Archivos modificados — fase RED

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/tariff-export.spec.ts` | **nuevo** | T1–T19. El `.xlsx` se genera de verdad sobre un `PassThrough` y se relee con `libro.xlsx.load(...)`, la misma API del importador. `DataSource` simulado con un mini-motor que aplica el keyset, el filtro de rama sobre dígitos y el `LIMIT` reales. |
| `src/tariffs/tariffs.controller.spec.ts` | ampliado | T20 y T21, y el **tercer argumento** del constructor (`TariffExportService`) en el bloque de delegación. Se extraen dos ayudantes, `rutaDe` y `comoDependencia`. |
| `src/tariffs/tariff-import.service.spec.ts` | ampliado | T22–T28 en dos bloques nuevos, más `crearLibroExportado`, que arma el libro de dos hojas con los encabezados exactos que produce la exportación. |
| `src/common/filters/http-exception.filter.spec.ts` | ampliado | T29. `crearHost` acepta ahora `headersSent` y expone `destroy`; por omisión `headersSent` es `false`, así que **los nueve tests que ya existían no cambian de comportamiento**. |
| `feature_list.json` | modificado | Feature #6 a `status: "red"`, `red_modo: "nuevo"` y su `tdd_contract` con 29 entradas de Nivel A y 5 de Nivel B. |
| `progress/current.md` | modificado | Plan de la fase, batería y estado de las verificaciones. |
| `progress/impl_exportacion_a_excel.md` | **nuevo** | Este documento. |

**Código de producción tocado: ninguno.** Ni un import, ni una firma vacía. No existe
`tariff-export.service.ts`, no se tocaron `tariffs.controller.ts`, `tariff-import.service.ts`,
`http-exception.filter.ts`, `tariffs.module.ts`, `dto/tariff.dto.ts` ni `main.ts`.

---

## Decisiones de esta fase

1. **El `DataSource` se simula con un mini-motor, no con un `mockResolvedValue` plano.** El doble
   aplica de verdad `code > :ultimo`, el `LIMIT` que pide el servicio y el filtro de rama sobre
   dígitos. Es lo que permite que T1, T2, T11 y T12 afirmen sobre la **paginación** y no sólo sobre el
   contenido: con un mock que devuelve siempre lo mismo, una implementación con `OFFSET` pasaría igual.
2. **La batería fija el contrato de consultas**, porque sin él T11–T14 no son verificables. Página de
   aranceles: SQL con `code > $1` y parámetros `[ultimoCodigo, prefijoLike | null, limite]`; sinónimos:
   SQL sobre `synonyms` con `[idsDeLaPagina]`; resolución de la rama: SQL por `id` con `[rootId]`. El
   prefijo se pasa **siempre**, `null` cuando no hay rama, para que el `where` nunca se construya
   dinámicamente y nunca pueda quedar vacío (acoplamiento #13: en TypeORM 1.x eso **lanza**).
3. **T12 se prueba marcando lo ya entregado, no midiendo memoria.** Al pedir la página siguiente, el
   doble sobrescribe las descripciones de la página anterior. Si el servicio hubiera guardado las filas
   para escribirlas al final —que es exactamente el defecto que el criterio 3 prohíbe—, el archivo
   saldría con el texto de la marca. Es determinista y no depende del recolector de basura.
4. **T14 se observa en el orden de las consultas.** La implementación equivocada que hay que detectar
   es la que **intercala** las dos hojas: ésa recorre `tariffs` **una** vez y consulta sinónimos por el
   camino. La correcta hace **dos** pasadas, y todas las consultas de sinónimos caen en la segunda. El
   test afirma que la primera pasada terminó completa antes de la primera consulta de sinónimos.
5. **El texto del rechazo por sinónimo repetido lo fija esta batería:** `El sinonimo esta repetido
   antes en el mismo archivo`. El diseño pedía «conservar el rechazo con su número de fila y su
   motivo» sin fijar el texto; si T23 sólo afirmara «fue rechazado», **pasaría hoy** (el importador ya
   lo rechaza, por el motivo equivocado) y no probaría nada.
6. **`comoDependencia<T>()` en vez de `x as unknown as T` en línea.** Mientras
   `TariffExportService` no existe, su tipo es `any` y `no-unnecessary-type-assertion` marca esas
   aserciones como innecesarias — y son **auto-corregibles**: el hook `PostToolUse`, que corre
   `eslint --fix` en **cada** guardado, las borraría, y el archivo quedaría sin compilar en cuanto el
   servicio apareciera. Con la conversión dentro de una función genérica no hay aserción que quitar.
   Es el acoplamiento **#14** mordiendo en su forma exacta.
7. **`crearHost` del filtro conserva el comportamiento anterior por omisión.** `headersSent` es
   `false` si no se pide otra cosa, así que T29 es aditivo y los nueve tests que ya existían siguen
   ejerciendo la rama de siempre.

---

## Desviaciones del diseño

| Qué dice el diseño | Qué se hizo | Por qué |
|---|---|---|
| §5, nota: «T10, T25–T28 generan un `.xlsx` de verdad en memoria con `WorkbookWriter` sobre un `PassThrough`» | **T10 sí** (lo genera el propio servicio con `WorkbookWriter`). **T25–T28** arman su libro con `libro.xlsx.writeBuffer()`, que es el ayudante `crearExcel` que ya vive en ese spec | El artefacto es el mismo `.xlsx` y lo que esos cuatro tests prueban es el **lector**, no el escritor. Montar un `WorkbookWriter` para un fixture de dos filas añade ceremonia sin añadir cobertura, y se separaría del precedente del propio archivo |
| §5, tabla: los 29 `it()` con su texto exacto | Idéntico, sin una coma de diferencia | — |

Nota menor detectada en el diseño, sin efecto: el párrafo de cabecera de §5 dice «T19 (*importa todos
los sinonimos de un mismo arancel*)», pero en la tabla ese texto es **T22**; T19 es el del log. Se
siguió **la tabla**, que es la que el `tdd_contract` tiene que reproducir literalmente.

---

## Verificaciones ejecutadas — y la que queda PENDIENTE

> **`pnpm run <script>` está bloqueado en esta máquina hasta el 2026-09-11 ~11:36 UTC.** pnpm 12
> verifica el lockfile antes de correr cualquier script y rechaza `better-auth@1.7.4` por
> `minimumReleaseAge`. Está comprobado y documentado en `docs/verifications.md` §6.7 y en
> `progress/current.md`; **no se reintroduce `minimumReleaseAgeExclude`** y no se tocan
> `pnpm-workspace.yaml`, `.npmrc` ni `pnpm-lock.yaml`. Las herramientas se corrieron **directo**, que
> es exactamente lo que los scripts de `package.json` invocan.

| Qué | Comando exacto | Resultado |
|---|---|---|
| Pruebas (`pnpm test`) | `node --experimental-vm-modules node_modules/jest/bin/jest.js` | **4 suites en rojo, 15 en verde; 6 fallos + 1 suite que no arranca.** Es la Evidencia RED de arriba |
| Typecheck de `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | **9 errores, los 9 dentro de los archivos del `tdd_contract`.** Es la otra mitad de la Evidencia RED |
| Typecheck de `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | **Limpio, 0 errores.** La suite e2e no se tocó en esta fase |
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | Hallazgos **únicamente** en `src/tariffs/tariff-export.spec.ts`, y **todos** son cascada del módulo inexistente (`no-unsafe-*` y `restrict-plus-operands` sobre valores de tipo `error`). Desaparecen solos en GREEN. **Ningún archivo fuera de la batería reporta nada** |
| Compilación (`pnpm run build`) | `node_modules/.bin/nest build` | **Exit 0, compila limpio.** `tsconfig.build.json` excluye los specs, así que el rojo de la batería no afecta al artefacto de producción |
| Gate completo | `node scripts/harness/verify.mjs` | Ver abajo |

### El gate

El gate se corrió hasta donde el entorno lo permite. **El CHECK 5 invoca `pnpm run build` por dentro
y por eso falla**, por el bloqueo de pnpm y no por esta feature. Eso **no se parchea**: el gate no se
modifica para sortear un problema temporal de entorno, y por eso `scripts/harness/verify.mjs` queda
byte por byte como estaba. La compilación se verificó **por separado** con `node_modules/.bin/nest
build` (exit 0), que es exactamente el comando que ese script ejecuta.

Lo que **sí** confirmó el gate en esta corrida, literal:

```
[OK] Fase RED: 7 fallo(s) esperado(s) dentro de la bateria:
  src/common/filters/http-exception.filter.spec.ts -> "HttpExceptionFilter con las cabeceras ya enviadas registra y destruye la respuesta en vez de intentar escribir JSON"
  src/tariffs/tariff-export.spec.ts (la suite no corrio: error de compilacion o de carga)
  src/tariffs/tariff-import.service.spec.ts -> "TariffImportService - deduplicacion segun el modo importa todos los sinonimos de un mismo arancel, no solo el primero"
  src/tariffs/tariff-import.service.spec.ts -> "TariffImportService - deduplicacion segun el modo rechaza el mismo sinonimo repetido en el archivo, que es la restriccion real de la base"
  src/tariffs/tariff-import.service.spec.ts -> "TariffImportService - seleccion de hoja por nombre la importacion de sinonimos lee la hoja Sinonimos y no la de aranceles"
  src/tariffs/tariffs.controller.spec.ts -> "TariffsController - autorizacion declarada el endpoint de exportacion exige rol de administrador"
  src/tariffs/tariffs.controller.spec.ts -> "TariffsController - autorizacion declarada la ruta export se declara antes de la ruta por id"

[INFO] Fase RED (nuevo): typecheck, lint y jest toleran fallos SOLO en los archivos del tdd_contract:
       src/tariffs/tariff-export.spec.ts, src/tariffs/tariffs.controller.spec.ts,
       src/tariffs/tariff-import.service.spec.ts, src/common/filters/http-exception.filter.spec.ts.
[INFO] Fase RED: 6 error(es) de tipos en src/tariffs/tariff-export.spec.ts (tolerado: es parte de la bateria en rojo).
[INFO] Fase RED: 3 error(es) de tipos en src/tariffs/tariffs.controller.spec.ts (tolerado: es parte de la bateria en rojo).
[INFO] Fase RED: 104 hallazgo(s) de lint en archivos de la bateria (tolerados).
[INFO] Fase RED: cobertura no evaluada (lineas 85.46%, sentencias 84.79%, funciones 75.14%, ramas 67.32%); se exige al pasar a green.

[BASELINE] 0 advertencias de deuda == baseline 0.

[ERR ] El build fallo. Resuelve los errores de compilacion antes de avanzar.
[FAIL] 1 error(es), 1 advertencia(s). El entorno NO esta listo.
```

El **único** `[ERR]` es el build, y su causa literal, leída del propio CHECK 5, es
`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` sobre `@better-auth/core@1.7.4` y sus 7 paquetes hermanos.
No hay ningún error de compilación: `nest build` da exit 0.

- **Estructura, toolsets, trazabilidad y evidencia RED:** en verde. El CHECK 3c comprueba en disco que
  cada `it()` declarado existe con su texto exacto en su archivo; se verificó además a mano contra las
  29 entradas de Nivel A: **0 faltantes**.
- **Una sola feature activa:** se comprobó **antes** de escribir nada. #1 y #4 `done`, #2 y #5
  `pending`, #3 `blocked`. La #6 es la única que pasa a `red`.
- **Advertencias de deuda: 0 == baseline 0** de `docs/verifications.md` §4, leído del documento.
- Advertencia de entorno preexistente: Node 24.20.0 contra el 24.21.0 de `.nvmrc`. Cumple la línea 24
  LTS; no la introdujo esta feature.
- **La cobertura no se evalúa en fase RED** y no se toca el piso: el trinquete se revisa al pasar a
  `green`, con la implementación escrita.

**⚠️ La corrida formal de `pnpm run harness:verify` queda PENDIENTE** hasta que se levante el bloqueo
(2026-09-11 ~11:36 UTC). **El Nivel A NO se declara cumplido en esta fase.** Lo que se afirma aquí es
que las herramientas que el gate encadena se corrieron una por una y dieron el resultado que la fase
RED espera; lo que falta es que el propio gate lo confirme de punta a punta y termine en `[OK]`.

---

## Prueba de Nivel B — DECLARADA, no ejecutada

Toda la batería corre con `DataSource` simulado. No demuestra nada de lo siguiente, y por
construcción no puede:

| | Qué comprobar | Cómo | Estado |
|---|---|---|---|
| **B11** | **Ida y vuelta completa contra PostgreSQL real:** exportar lo sembrado, volver a subir el mismo archivo a `/api/tariffs/import` y a `/api/tariffs/import/synonyms`, y verificar que `count(tariffs)` y `count(synonyms)` **no cambian** y que `arancelesCreados` y `sinonimosCreados` son `0`. **Es el criterio 2 entero** | bloque `B11` nuevo en `test/app.e2e-spec.ts`, con `pnpm run test:e2e:docker` | Pendiente (fase GREEN) |
| **B12** | Que el envoltorio estándar **no** aparece en la cadena real de Express, con el interceptor y el filtro globales puestos: los dos primeros bytes del cuerpo son `PK` | mismo bloque | Pendiente |
| **B13** | **403 para un `client`** en la cadena real de guards. T20 sólo prueba que el decorador está puesto | mismo bloque, junto a `B6` | Pendiente |
| **B14** | **Memoria acotada con los 11,306 reales:** exportar con `--max-old-space-size` acotado y medir | manual, contra el PostgreSQL desechable de `compose.yaml`. **Nunca contra la base con los datos reales** | Pendiente |
| **B15** | Que el `.xlsx` abre en Excel/LibreOffice sin aviso de archivo dañado | manual, una vez | Pendiente |
| **B16** | Que el front recibe el nombre de archivo: depende de `exposedHeaders` y de si descarga con `fetch` o con `<a href>` | manual, coordinado con la sesión de `arancode-web` | Pendiente (P5 del diseño) |

⚠️ Los seis requieren **Node 24 LTS** (el de `.nvmrc`), el mismo piso que el CHECK 2 exige para el
Nivel A.

---

## Acoplamientos revisados

De los veinte de [`.claude/agents/planner.md`](../.claude/agents/planner.md), esta fase tocó éstos:

| # | Cómo se respetó |
|---|---|
| **#7** `ResponseInterceptor` global | T15 fija que el handler **devuelve `undefined`** y escribe por `res`. La exclusión es implícita (`@Res()` sin `passthrough`) y por eso necesita una prueba que la sostenga: si alguien añade `passthrough: true`, el `.xlsx` sale dentro de `resource` como JSON |
| **#8** `HttpExceptionFilter` global | T29. Con cabeceras ya enviadas, `response.status().json()` revienta dentro del propio filtro y el cliente se queda con un zip truncado que dice 200. El doble de `crearHost` conserva `headersSent: false` por omisión, así que ningún test anterior cambia |
| **#9** No hay `ValidationPipe` global | La batería importa `ExportarArancelesDto` de `dto/tariff.dto`, es decir, **exige que el contrato exista como esquema de zod**. Ése es el error `TS2724` de la Evidencia RED |
| **#10** El nivel se **deduce** del código | T6/T7: la columna `level` es informativa y **no** se llama `Arancel`, que es alias de `code`. Con ese encabezado el importador leería el nivel como si fuera el código |
| **#11** Huecos en el árbol y orden de ancestros | T9 fija que **no se exporta `parentId`**: el importador recalcula el padre con `codigosAncestros`, del más cercano al más lejano. Imponerlo desde el archivo pondría ramas enteras en el lugar equivocado, con aspecto válido |
| **#12** `bigint` y `numeric` llegan como **STRING** | El fixture declara `dai: string \| null` a propósito. T8 fija que `null` sale como **celda vacía** y `'0.00'` como el número `0`: la conversión ocurre una sola vez, al escribir la celda, igual que en `aDto` |
| **#13** TypeORM 1.x endurece la API | El keyset **nunca** produce un criterio vacío: la primera página usa `code > ''` y el prefijo viaja siempre como parámetro (`null` si no hay rama), en vez de un `where` construido dinámicamente que pueda quedar vacío |
| **#14** `eslint --fix` borra aserciones necesarias | Los fixtures se declaran con **`satisfies`** y no con anotación de tipo, y las conversiones de dependencia viven dentro de `comoDependencia<T>()`. Ver la decisión 6: aquí el acoplamiento mordió de verdad, no en teoría |
| **#16** ESM puro con `require(esm)` | `exceljs` se importa como `import ExcelJS from 'exceljs'`, igual que en el importador, y Jest se invoca con `--experimental-vm-modules` |
| **#17 / #18** Guards por DI y su orden | **No se declara ningún guard nuevo:** se reutiliza el `@UseGuards(SessionGuard, RolesGuard)` que ya está en `TariffsController`, y el test que fija ese orden ya existía y sigue en verde |
| **#19** Winston escribe a archivo **rotado** | T19: el `catch` de la fase 2 registra el alcance y el mensaje del error, y la prueba afirma que el texto de las filas **no** aparece en ninguna llamada al logger. Ni en este documento ni en ningún spec hay hashes, secretos, cadenas de conexión ni datos reales |
| **#5** `synchronize: false` | **No aplica: no se toca el esquema.** No hay columna, índice, restricción ni enum nuevo, así que no hay que correr `pnpm run db:cargar -- --solo-esquema` ni reconstruir los índices GIN de trigramas |
| **#1–#4, #20** better-auth | **No aplican.** Nada de esta feature toca la autenticación. Lo único cercano es `created_by`, y T9 fija que **no se exporta** |

---

---
---

# Fase GREEN — el código

**Fecha:** 2026-09-11. **Arrancó con el "go" explícito de Kevin sobre la batería en rojo** (puerta
humana, arriba).

**Resultado:** **246/246 pruebas en verde, 19/19 suites** (las 227 de antes más las 19 de
`tariff-export.spec.ts`, que en RED ni siquiera arrancaba), **lint en 0 hallazgos**, typecheck y
compilación limpios.

**Los 29 `it()` de la batería conservan su nombre exacto y el `tdd_contract` no se tocó.** De las
pruebas se cambió **una sola línea**: la forma de la aserción de T15, que colisionaba con
`no-confusing-void-expression` y **no se podía resolver desde el código de producción**. Lo decidió
**Kevin el 2026-09-11** (opción A) después de que esta fase lo reportara y lo midiera; el detalle
completo —qué colisionaba, por qué ninguna firma del handler lo evitaba, qué quedó en el archivo y por
qué prueba lo mismo— está abajo en
*[T15 contra el linter](#t15-contra-el-linter--resuelto-por-kevin-con-la-opción-a-2026-09-11)*. Nada
más de los cuatro specs se tocó.

---

## Archivos modificados — fase GREEN

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/tariff-export.service.ts` | **nuevo** | `TAMANO_PAGINA_EXPORTACION`, `AlcanceExportacion`, `prepararAlcance` y `escribir`. Paginación por keyset, escritura con `WorkbookWriter` fila a fila, y el `catch` que aborta la respuesta en vez de cerrarla. |
| `src/tariffs/dto/tariff.dto.ts` | ampliado | `exportarArancelesSchema` (+ `ExportarArancelesDto`): `rootId` espejando `listarArancelesSchema.parentId`, y `kind` con omisión `both`. |
| `src/tariffs/tariffs.controller.ts` | ampliado | `GET /tariffs/export` **antes** de `@Get(':id')`, con `@Roles(UserRole.Admin)`, `@Query(new ZodValidationPipe(...))`, `@Res()` **sin** `passthrough`, las tres cabeceras y la documentación de Swagger (`@ApiProduces` + `schema: { type: 'string', format: 'binary' }`). Tercer parámetro del constructor: `TariffExportService`. |
| `src/tariffs/tariffs.module.ts` | ampliado | `TariffExportService` en `providers`. |
| `src/tariffs/tariff-import.service.ts` | corregido | Las **dos correcciones autorizadas** del diseño §4.5: `leerArchivo(buffer, modo)` deduplica por `(code, description)` en `synonyms` y sólo por `code` en `tariffs`; y cada modo busca **su** hoja por nombre con caída a `worksheets[0]`. |
| `src/common/filters/http-exception.filter.ts` | corregido | Guarda de `headersSent` (§4.4.3, D5 autorizada por Kevin): registra y **destruye** la respuesta en vez de intentar escribir JSON sobre cabeceras ya enviadas. |
| `src/main.ts` | ampliado | `exposedHeaders: ['Content-Disposition']` en `enableCors`. |
| `test/app.e2e-spec.ts` | ampliado | Bloque `B11-B13` de Nivel B. **No se ejecuta aquí** (necesita Docker); queda escrito y con typecheck limpio. |
| `src/tariffs/tariff-export.spec.ts` | **1 línea**, autorizada por Kevin | La forma de la aserción de T15 (`await expect(...).resolves.toBeUndefined()`), por la colisión con `no-confusing-void-expression`. **El nombre del `it()` no cambió y el `tdd_contract` no se tocó.** Ver la sección de T15 |
| `feature_list.json` | modificado | Feature #6 a `status: "green"`. Piso de cobertura subido (trinquete, ver abajo). |
| `docs/verifications.md` | modificado | §4: cobertura medida, piso nuevo y renglón del histórico. |
| `progress/current.md` | modificado | Estado de la sesión. |

**Lo que NO se tocó, y es deliberado:** el `tdd_contract` de `feature_list.json` (ningún `it()` cambió
de nombre), los tres specs restantes de la batería, `eslint.config.mjs`, `sql/`,
`src/common/interceptors/response.interceptor.ts` (la exclusión del envoltorio se hace con `@Res()`,
no modificando el interceptor), `scripts/harness/verify.mjs`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`
y `.npmrc`. De `tariff-export.spec.ts` se cambió **sólo** la línea que Kevin autorizó.

---

## Decisiones de implementación

1. **`prepararAlcance` y `escribir` son dos métodos porque son dos fases.** Entre ellos pasa el primer
   byte. Lo que puede fallar —una rama inexistente— falla en el primero, mientras el
   `HttpExceptionFilter` todavía puede responder un JSON de error; el segundo **no relanza nunca**. La
   frontera dejó de ser una convención y pasó a ser verificable (T3 y T18).

2. **El `WHERE` del keyset nunca se construye dinámicamente.** El prefijo de la rama viaja **siempre**
   como parámetro (`null` cuando no hay rama) y la condición vive en el SQL como
   `($2::text IS NULL OR replace(t.code, '.', '') LIKE $2)`. La primera página usa `code > ''`. Así
   ningún criterio puede quedar vacío en runtime, que en TypeORM 1.x **lanza** (acoplamiento #13).

3. **La hoja `Sinonimos` se apoya en el índice que deja la pasada de aranceles, y eso lo fija la
   batería.** T13 exige **una** consulta de sinónimos por página y T14 exige que **las dos** consultas
   de páginas de aranceles ocurran **antes** de la primera consulta de sinónimos: con una segunda
   pasada que volviera a paginar `tariffs`, la primera página de esa pasada caería antes del primer
   sinónimo y T14 vería tres. Por eso la pasada de aranceles devuelve, por página, `{id, code,
   description}` —y **sólo** cuando el libro va a llevar hoja de sinónimos—, y la segunda pasada emite
   nada más las consultas de sinónimos. El resultado cumple el criterio 3 en lo que el criterio
   protege (nunca hay más de **una página de filas completas** viva, y las descripciones se escriben y
   se sueltan: T12), pero **hay que decirlo con honestidad**: ese índice tiene una entrada por arancel
   del alcance —con los datos de hoy, 11,306 entradas de código y descripción, del orden de 1 MB— y no
   es una cota constante. **B14 es justamente la medición que lo cierra.** Con `kind=tariffs` no se
   acumula nada.

4. **`dai` se convierte con `Number()` una sola vez, al escribir la celda**, igual que `aDto`
   (acoplamiento #12: `numeric` llega del driver como **cadena**). Y `null` sale como **celda vacía**,
   nunca como `0`: "sin DAI" y "DAI de 0%" son cosas distintas del negocio, y escribir `0` convertiría
   todo el catálogo sin arancel en catálogo con arancel cero al reimportarlo, sin que nada fallara.

5. **La deduplicación del importador se decide por modo, con la llave de la restricción real.**
   `claveDeDuplicado` devuelve `code` en modo `tariffs` y `` `${code}|${description}` `` en modo
   `synonyms`. El separador es `|` **porque el código no puede contenerlo** (`codigoArancel` sólo
   admite dígitos y puntos): la pareja se reconstruye sin ambigüedad, y una concatenación a secas haría
   colisionar `('01', '02X')` con `('0102', 'X')`. El texto del rechazo sale de `MOTIVO_REPETIDO`, una
   tabla por modo, para que el motivo y la llave no se separen nunca.

6. **La hoja se elige por nombre con caída a `worksheets[0]`.** `hojaDelModo` usa
   `libro.getWorksheet('Aranceles' | 'Sinonimos') ?? libro.worksheets[0]`. La caída es lo que conserva
   la compatibilidad hacia atrás **completa** (T27: un archivo de una sola hoja se lee igual que hasta
   hoy) y el nombre es lo que cierra el agujero caro (T26).

7. **En el filtro, el log va ANTES de la guarda de `headersSent`.** Si la guarda se pusiera primero, un
   error a media escritura se perdería sin dejar rastro — justo el caso en el que más falta hace saber
   qué pasó. Se registra, y entonces se destruye la respuesta. La guarda es aditiva: sólo entra en una
   rama que hoy **es un crash**, así que no puede empeorar ningún camino de los ~15 endpoints que pasan
   por ahí (los nueve tests que ya existían del filtro siguen ejerciendo la rama de siempre y siguen en
   verde).

8. **En el `catch` de la fase 2 se registran el alcance y el mensaje del error, y nada más.** Winston
   escribe a archivo **rotado**: lo que se loguea queda en disco (acoplamiento #19). T19 lo fija
   afirmando que el texto de las filas **no** aparece en ninguna llamada al logger.

---

## Refactor aplicado con la batería en verde

Todo esto se hizo **después** de tener las 246 pruebas en verde, y se volvió a correr Jest tras cada
paso: siguió en 246/246, que es lo que dice que el refactor no cambió comportamiento.

| Qué se limpió | Por qué |
|---|---|
| `hojaDelModo`, `claveDeDuplicado`, `HOJA_DEL_MODO` y `MOTIVO_REPETIDO` extraídos a funciones y tablas de módulo en `tariff-import.service.ts` | `leerArchivo` ya era el método más largo de la clase. Con las dos correcciones dentro en línea quedaba con dos `if` más y dos literales de texto sueltos; extraídos, el método sólo dice *"deduplica por la llave de este modo"* y la regla vive en un lugar donde se lee de un vistazo. |
| `escribir` partido en `escribirAranceles` y `escribirSinonimos` | La regla 4 de la clase (las hojas van **en serie**) se ve en la estructura del código y no sólo en un comentario: la segunda función no puede empezar antes de que la primera haya devuelto. |
| Las tres consultas movidas a constantes de módulo (`SQL_PAGINA_ARANCELES`, `SQL_SINONIMOS_DE_LA_PAGINA`, `SQL_RAIZ_DE_LA_RAMA`) | El contrato de consultas que la batería fija queda legible en un bloque, junto al comentario que explica por qué es keyset y no `OFFSET`. |
| `MIME_XLSX` como constante del controlador | Aparecía dos veces (cabecera y `@ApiProduces`) y son la misma cosa: dos copias se desincronizan sin que nada falle. |

---

## T15 contra el linter — RESUELTO por Kevin con la opción A (2026-09-11)

**Cerrado. Ya no es una decisión pendiente.** Queda escrito porque toca una línea de una batería que
había pasado por la puerta humana, y el `reviewer` tiene que poder ver qué cambió, quién lo autorizó y
por qué prueba lo mismo.

### El hallazgo

Con la batería recién puesta en verde, `eslint . --max-warnings=0` terminaba con **exactamente un
hallazgo**, y estaba dentro de la propia batería:

```
src/tariffs/tariff-export.spec.ts
  654:22  error  Placing a void expression inside another expression is forbidden.
                 Move it to its own statement instead  @typescript-eslint/no-confusing-void-expression
```

La línea era la de T15:

```ts
const devuelto = await controlador.exportar(consultaDeExportacion({ kind: 'both' }), res);

expect(devuelto).toBeUndefined();
```

**Por qué no lo arreglaba el código de producción.** La regla marca cualquier expresión cuyo tipo sea
`VoidLike`, y `VoidLike` es `Void | Undefined` (comprobado leyendo
`node_modules/.pnpm/@typescript-eslint+eslint-p.../dist/rules/no-confusing-void-expression.js`, no de
memoria). Se probaron **las dos** firmas posibles del handler y el hallazgo aparecía con las dos:

- `exportar(): Promise<void>` → aparece.
- `exportar(): Promise<undefined>` → **aparece igual**.

Tampoco hay opción de la regla que lo permita: `ignoreVoidOperator` obligaría a escribir
`void await ...` en el propio spec, y `ignoreVoidReturningFunctions` sólo aplica a `return` y a arrow
functions de cuerpo corto. Cualquier firma que sí pasara —`Promise<unknown>`, una unión— sería mentir
sobre el tipo para contentar al linter, y el handler dejaría de decir lo único que importa: que **no
devuelve cuerpo**. Por eso la firma quedó en `Promise<void>`, la del diseño §4.7.

### La decisión y lo que quedó en el archivo

Kevin eligió la **opción A**: cambiar esa sola aserción a la forma que el propio spec ya usaba en T18.
Lo que hay hoy en `src/tariffs/tariff-export.spec.ts`:

```ts
it('escribe en la respuesta y no devuelve cuerpo, para que el ResponseInterceptor no lo envuelva', async () => {
  const { controlador, exportador } = crearControlador();
  const { res } = crearRespuesta();
  exportador.prepararAlcance.mockResolvedValue(ALCANCE_COMPLETO);
  exportador.escribir.mockResolvedValue(undefined);

  await expect(
    controlador.exportar(consultaDeExportacion({ kind: 'both' }), res),
  ).resolves.toBeUndefined();
  expect(exportador.escribir).toHaveBeenCalledWith(ALCANCE_COMPLETO, res);
});
```

**Qué cambió y qué no:**

- **Cambió sólo la forma de leer el valor devuelto.** Antes se guardaba en una variable y se afirmaba
  sobre ella; ahora se afirma sobre la promesa con `.resolves`. Es **la misma aserción**: que el handler
  resuelve a `undefined`, es decir que **no devuelve cuerpo** y el `ResponseInterceptor` no tiene nada
  que envolver. Si alguien le pusiera `passthrough: true` al `@Res()`, o hiciera que el handler
  devolviera algo, esta prueba cae exactamente igual que la anterior.
- **No cambió el nombre del `it()`**, así que el `tdd_contract` de `feature_list.json` **no se tocó** y
  el CHECK 3c sigue casando el texto literal en disco.
- **No cambió ninguna otra línea de la batería**: ni las otras 28 pruebas, ni los fixtures, ni los
  ayudantes, ni el comentario de cabecera de T15.
- **No se tocó `eslint.config.mjs`** (la opción B quedó descartada) ni el código de producción por este
  motivo.

**Por qué la forma alterna es la preferible aquí, y no sólo la que calla al linter:** `.resolves` es el
precedente de este mismo archivo (T18 lo usa) y no deja una variable intermedia cuyo único tipo posible
es "nada". La regla que la obligó existe justamente para eso: una variable de tipo `void` es una
variable que no se puede usar.

### Verificación de la opción A, con los comandos exactos

Corridos el 2026-09-11 **después** de aplicar el cambio:

| Qué | Comando exacto | Resultado |
|---|---|---|
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | **exit 0, 0 hallazgos.** El CHECK 5c lo confirma: `[OK] Lint limpio en 67 archivo(s) (0 errores, 0 advertencias)` |
| Pruebas + cobertura | `node --experimental-vm-modules node_modules/jest/bin/jest.js --coverage` | **246/246 en verde, 19/19 suites.** Cobertura **86.91 / 86.05 / 76.66 / 68.62** (líneas/sentencias/funciones/ramas) |
| Typecheck `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | **exit 0** |
| Typecheck `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | **exit 0** |
| Gate | `node scripts/harness/verify.mjs` | `[FAIL]` con **1 solo error**: el CHECK 5, que invoca `pnpm run build` por dentro. **Todo lo demás en `[OK]`** |

La cobertura contra el **piso nuevo** que esta misma pasada subió (83 / 82 / 73 / 65): **por encima en
las cuatro métricas**, con holgura 3.91 / 4.05 / 3.66 / 3.62 — por debajo de los 5 puntos, así que el
trinquete ya no vuelve a dispararse y **no hubo que bajar ningún piso**.

---

## Desviaciones del diseño — fase GREEN

| Qué dice el diseño | Qué se hizo | Por qué |
|---|---|---|
| §4.2: la segunda pasada trae los sinónimos "sobre los ≤1000 ids de la página" | Igual, pero los ids (con su código y su descripción) los deja la **primera** pasada en vez de volver a paginar `tariffs` | Lo **fija la batería**: T14 cuenta las consultas de páginas de aranceles que ocurren antes de la primera de sinónimos y exige 2. Ver la decisión 3, con su consecuencia de memoria escrita sin adornos |
| §4.7: `prepararAlcance(dto)` / `escribir(alcance, destino)` | Idéntico, con `destino: Writable` | — |
| §4.7: el handler devuelve `Promise<void>` | Idéntico | Se probó `Promise<undefined>` para intentar cerrar el hallazgo de lint; no lo cierra, así que se volvió a la firma del diseño |
| §2.2: tres cabeceras, sin `Content-Length` | Idéntico | — |
| §5: B11 en `test/app.e2e-spec.ts` | Se escribió el bloque **B11-B13** completo (los tres casos caben en el mismo bloque y comparten la sesión) | Menos ceremonia, mismo alcance |

---

## Verificación Nivel A — qué se corrió y qué queda PENDIENTE

> **`pnpm run <script>` sigue bloqueado en esta máquina.** pnpm 12 verifica el lockfile contra sus
> políticas de cadena de suministro antes de correr cualquier script y rechaza `better-auth@1.7.4` y
> sus 7 paquetes hermanos por `minimumReleaseAge` (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`,
> publicados el 2026-09-10 11:33 UTC). **No se reintrodujo `minimumReleaseAgeExclude`**
> (`docs/verifications.md` §6.7 lo prohíbe), no se tocaron `pnpm-workspace.yaml`, `.npmrc` ni
> `pnpm-lock.yaml`, y **no se parcheó `scripts/harness/verify.mjs`**. Las herramientas se corrieron
> **directo**, que es exactamente lo que los scripts de `package.json` invocan.

| Qué | Comando exacto | Resultado |
|---|---|---|
| Pruebas | `node --experimental-vm-modules node_modules/jest/bin/jest.js` | **246/246 en verde, 19/19 suites.** 0 fallos |
| Cobertura | `node --experimental-vm-modules node_modules/jest/bin/jest.js --coverage` | líneas **86.91** · sentencias **86.05** · funciones **76.66** · ramas **68.62** |
| Typecheck `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | **limpio, 0 errores** |
| Typecheck `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | **limpio, 0 errores** (incluye el bloque B11-B13 nuevo) |
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | **exit 0, 0 hallazgos** en 67 archivos (tras la opción A de T15) |
| Compilación | `node_modules/.bin/nest build` | **exit 0, compila limpio** |
| Gate | `node scripts/harness/verify.mjs` | `[FAIL]` con **1 error**: el CHECK 5, que invoca `pnpm run build` por dentro y muere en la política de pnpm — **no hay ningún error de compilación**. Todo lo demás en `[OK]`: 1, 1b, 3, 3b, 3c, 3d, 3e, 4, 5b, **5c (lint limpio)**, 6 y 6b |

### Cobertura contra el piso, y el trinquete

El piso vigente se leyó de `feature_list.json → rules.cobertura_minima` y de `docs/verifications.md`
§4 **en el momento de cerrar**, no de memoria:

| Métrica | Piso anterior | Medido | Holgura | Piso nuevo |
|---|---|---|---|---|
| Líneas | 80 | **86.91** | +6.91 | **83** |
| Sentencias | 80 | **86.05** | +6.05 | **82** |
| Funciones | 71 | **76.66** | +5.66 | **73** |
| Ramas | 62 | **68.62** | +6.62 | **65** |

Las **cuatro** métricas pasaron los 5 puntos de holgura que `docs/verifications.md` §4 fija como
disparador, así que **el piso subió en esta misma pasada** —es un trinquete— en `feature_list.json` y
en `docs/verifications.md` §4, con su renglón en el histórico. El piso nuevo deja menos de 5 puntos de
holgura en las cuatro, que es donde el trinquete se detiene. El CHECK 6b confirmó
`[OK] Cobertura sobre el minimo`.

### Advertencias de deuda

**0 == baseline 0**, leído de `docs/verifications.md` §4 (no de memoria). El gate lo confirma:
`[BASELINE] 0 advertencias de deuda == baseline 0`. **No se introdujo ninguna advertencia nueva.**

Advertencia de **entorno** preexistente, que no cuenta y no la introdujo esta feature: Node 24.20.0
contra el 24.21.0 que acuerda `.nvmrc` (cumple la línea 24 LTS).

### ⚠️ El Nivel A **NO** se declara cumplido

Falta **una** cosa, y no es opinable: **la corrida formal de `pnpm run harness:verify`**, que sólo se
puede hacer cuando el bloqueo de pnpm se levante (hoy 2026-09-11, alrededor de las 11:36 UTC: el corte
de `minimumReleaseAge` son 24 h desde la publicación de `better-auth@1.7.4`).

Lo que sí se afirma: **cada herramienta que el gate encadena se corrió por separado** y dio el
resultado de la tabla de arriba, y el propio gate llegó a `[OK]` en **todos** sus checks menos el 5,
que es el que invoca `pnpm run build`. Lo que falta es que lo confirme de punta a punta y termine en
`[OK]`. El gate **no se parcheó** para sortear el bloqueo.

(El punto de T15 que esta fase reportó quedó **cerrado** con la opción A de Kevin: el CHECK 5c está en
`[OK]`.)

---

## Prueba de Nivel B — DECLARADA

Las 29 pruebas de Nivel A corren con `DataSource` simulado. **No demuestran** nada de lo de abajo y por
construcción no pueden. Todas requieren **Node 24 LTS** (el de `.nvmrc`).

| | Qué comprobar | Cómo | Estado |
|---|---|---|---|
| **B11** | **Ida y vuelta completa contra PostgreSQL real:** exportar lo sembrado, volver a subir el **mismo archivo** a `/api/tariffs/import` y a `/api/tariffs/import/synonyms`, y verificar que `count(tariffs)` y `count(synonyms)` **no cambian** y que `arancelesCreados` y `sinonimosCreados` son `0`. **Es el criterio 2 entero** | `test/app.e2e-spec.ts`, bloque `B11-B13`, prueba *"B11: reimportar el archivo exportado no crea ni pierde ningun registro"*. Comando: `pnpm run test:e2e:docker` | **Escrita**, pendiente de ejecutar: necesita Docker y `pnpm`, los dos bloqueados en esta máquina |
| **B12** | Que el envoltorio estándar **no** aparece en la cadena real de Express, con el interceptor y el filtro globales puestos: los dos primeros bytes del cuerpo son `PK` | mismo bloque, prueba *"B12: el cuerpo es el zip del .xlsx, sin el envoltorio estandar"* | **Escrita**, pendiente de ejecutar |
| **B13** | **403 para un `client`** en la cadena real de guards. T20 sólo prueba que el decorador está puesto | mismo bloque, prueba *"B13: un cliente autenticado NO puede exportar el catalogo"* | **Escrita**, pendiente de ejecutar |
| **B14** | **Memoria acotada con los 11,306 reales**, incluido el índice de la decisión 3: exportar con `--max-old-space-size` acotado y medir el RSS | manual, contra el PostgreSQL desechable de `compose.yaml`. ⚠️ **Nunca contra la base con los datos reales** | Pendiente — **es la que cierra el criterio 3** |
| **B15** | Que el `.xlsx` abre en Excel/LibreOffice sin aviso de archivo dañado | manual, una vez | Pendiente |
| **B16** | Que el front recibe el nombre de archivo: depende de `exposedHeaders` (ya puesto en `main.ts`) y de si descarga con `fetch` o con `<a href>` | manual, coordinado con la sesión de `arancode-web` | Pendiente (P5 del diseño) |

**Responsable de ejecutar B11–B13:** quien tenga Docker disponible, en cuanto se levante el bloqueo de
pnpm (`pnpm run test:e2e:docker`). **B14–B16 las ejecuta Kevin** o quien cierre la feature; B16 se
coordina con la sesión del front.

⚠️ `test/app.e2e-spec.ts` **no se ejecutó** en esta fase. Lo que sí se verificó es que **compila**
(`tsc --noEmit -p test/tsconfig.json`, limpio) y que pasa el lint.

---

## Acoplamientos revisados — fase GREEN

| # | Cómo se respetó al escribir el código |
|---|---|
| **#7** `ResponseInterceptor` global | `@Res()` **sin `passthrough`**: NestJS marca la respuesta como ya atendida y el envoltorio que el interceptor construye nunca llega al socket. **El interceptor no se modificó**, así que ningún otro endpoint cambió de comportamiento. La exclusión es implícita y por eso la sostiene T15 (y B12 en la cadena real) |
| **#8** `HttpExceptionFilter` global | Guarda de `headersSent`: registra y destruye. El log va **antes** de la guarda para no perder el rastro. Los nueve tests que ya existían del filtro siguen en verde sin cambios |
| **#9** No hay `ValidationPipe` global | `@Query(new ZodValidationPipe(exportarArancelesSchema))` en el endpoint. Sin él, un `rootId` arbitrario entraría crudo a la consulta: no falla, procesa basura |
| **#10** El nivel se **deduce** del código | Las columnas `level` y `parentCode` del archivo son **informativas** y ningún encabezado se llama `arancel` ni `partida` (alias de `code`). El importador sigue deduciendo el nivel del código |
| **#11** Huecos en el árbol y orden de ancestros | **No se exporta `parentId`**: el importador recalcula el padre con `codigosAncestros`, del más cercano al más lejano. Imponerlo desde el archivo pondría ramas enteras en el lugar equivocado, con aspecto válido |
| **#12** `bigint` y `numeric` llegan como **STRING** | `dai` se convierte con `Number()` **una sola vez**, al escribir la celda. Los ids se tratan como cadenas de punta a punta |
| **#13** TypeORM 1.x endurece la API | El keyset nunca produce un criterio vacío: `code > ''` en la primera página y el prefijo **siempre** como parámetro. No hay ningún `update`/`delete` en esta feature |
| **#14** `eslint --fix` borra aserciones necesarias | El código nuevo **no usa ni una aserción de tipo**, así que no hay nada que el hook pueda borrar. `eslint --fix` se corrió sobre `tariff-export.service.ts` (sólo formato de Prettier) y el archivo siguió compilando |
| **#16** ESM puro con `require(esm)` | `import ExcelJS from 'exceljs'`, igual que el importador, y `ExcelJS.stream.xlsx.WorkbookWriter` desde ese mismo import. Jest con `--experimental-vm-modules` |
| **#17 / #18** Guards por DI y su orden | **No se declaró ningún guard nuevo:** se reutiliza el `@UseGuards(SessionGuard, RolesGuard)` del controlador, en ese orden, y `TariffsModule` ya importa `AuthModule`. El proveedor nuevo se registró en `providers` del módulo del controlador |
| **#19** Winston escribe a archivo **rotado** | El `catch` de la fase 2 registra alcance y mensaje del error, nunca filas ni descripciones. Ni este documento ni el código traen datos sensibles |
| **#5** `synchronize: false` | **No aplica: no se tocó el esquema.** No hay columna, índice, restricción ni enum nuevo, así que **no hay que correr `pnpm run db:cargar -- --solo-esquema` ni reconstruir los índices GIN de trigramas** |
| **#1–#4, #20** better-auth | **No aplican.** Nada de esta feature toca la autenticación. Lo único cercano es `created_by`, y **no se exporta** |

---

## Siguiente paso

1. **Correr `pnpm run harness:verify`** en cuanto se levante el bloqueo de pnpm (~11:36 UTC de hoy), y
   pegar el `[OK]`. Es lo único que le falta al Nivel A.
2. **Ejecutar el Nivel B** B11–B13 con `pnpm run test:e2e:docker`, y B14–B16 a mano. **B14 es la que
   cierra el criterio 3** (ver la decisión 3 sobre el índice de la segunda pasada).
3. **Reviewer.** La feature queda en `green`; **no se marcó `done`**: eso lo decide el reviewer.

El punto de T15 está **cerrado** (opción A de Kevin, 2026-09-11).

---
---

# Fase RED — correccion del orden de rutas

**Fecha:** 2026-09-11. **Vuelta acotada: un criterio nuevo, con su RED antes del arreglo.**
`red_modo`: **`nuevo`** — hoy el orden de declaracion es el equivocado, asi que la prueba **falla en
disco** antes de tocar el controlador.

**Por que existe esta vuelta.** La corrida de Nivel B de hoy (`node scripts/e2e-docker.mjs`) dio
**15 en verde y 1 en rojo**: **B11** en `test/app.e2e-spec.ts:376`, donde
`POST /api/tariffs/import/synonyms` devolvio **400 "Validacion fallida"** en vez de 201. No es un
defecto de esta feature: es un **defecto preexistente en produccion** que B11 destapo. Kevin autorizo
corregirlo dentro de la feature, con una prueba que fije el orden, igual que T21 ya lo fija para
`export` contra `@Get(':id')`.

## Confirmacion de la causa — por ejecucion, no por lectura

El diagnostico era: las rutas se declaran en el orden `@Post(':id/synonyms')` (250) →
`@Post('import')` (275) → `@Post('import/synonyms')` (303); Express resuelve por orden de
declaracion, asi que `POST /api/tariffs/import/synonyms` entra por `agregarSinonimo` con
`:id = 'import'` y su `@Body(new ZodValidationPipe(crearSinonimoSchema))` rechaza el cuerpo multipart.
**Se confirmo en tres pasos, todos ejecutados.**

**1. El fallo, reproducido.** `node scripts/e2e-docker.mjs -- --keep` contra el PostgreSQL
**desechable** de `compose.yaml` (nace vacio; nunca se apunto a una base con datos reales):

```
error: POST /api/tariffs/import/synonyms -> 400: Validacion fallida {"hostname":"DESKTOP-161M1PG","service":"arancode-api","timestamp":"2026-09-11 01:14:02"}
FAIL test/app.e2e-spec.ts (5.271 s)
  ● arancode API (Nivel B, PostgreSQL real) › B11-B13 - exportacion a Excel contra la base real › B11: reimportar el archivo exportado no crea ni pierde ningun registro

    expected 201 "Created", got 400 "Bad Request"

      at Object.<anonymous> (C:/Users/nivek/Desktop/Arancelario/arancode-api/test/app.e2e-spec.ts:376:10)

Test Suites: 1 failed, 1 total
Tests:       1 failed, 15 passed, 16 total
```

Notese que en la misma corrida **`POST /api/tariffs/import` si respondio 201** (no aparece en el log
de errores): el importador de aranceles se salva porque **no existe ningun `@Post(':id')`**.

**2. El cuerpo del 400, leido.** `supertest` no imprime el cuerpo cuando falla `.expect(201)`, asi que
se levanto la aplicacion **compilada** (`node_modules/.bin/nest build`, exit 0 → `node dist/main.js`)
contra la misma base desechable, con un administrador sembrado por SQL, y se repitieron las dos
peticiones multipart:

```
=== POST /api/tariffs/import/synonyms -> 400
{"statusCode":400,"message":"Validacion fallida","resource":{"errors":[{"campo":"(cuerpo)","motivo":"Invalid input: expected object, received undefined"}]},"isError":true}

=== POST /api/tariffs/import -> 400
{"statusCode":400,"message":"Validation failed (current file type is application/vnd...spreadsheetml.sheet, expected type is /(spreadsheetml\.sheet|ms-excel|vnd\.ms-excel|csv|text\/plain|octet-stream)/)","isError":true}
```

**Eso cierra el diagnostico.** El 400 de `/import/synonyms` trae `resource.errors` con la forma
`{campo, motivo}`, que **solo la produce `ZodValidationPipe`**, y el mensaje `Validacion fallida`, que
—como se comprobo leyendo `src/common/filters/http-exception.filter.ts:118-140`— es lo que
`HttpExceptionFilter` escribe **unicamente** cuando el mensaje llega como **arreglo**. El segundo 400
es el contraste que lo prueba: el de `/import` (ahi el `ParseFilePipe` rechazo el archivo de 4 bytes
del diagnostico, que no es un xlsx real) manda su mensaje como **cadena**, sin `resource`. Es decir:
la peticion a `/import/synonyms` **entro por `agregarSinonimo`**, no por `importarSinonimos`, que no
tiene ningun `@Body`. El endpoint de importacion de sinonimos **nunca ha sido alcanzable**.

Matiz honesto sobre el diagnostico recibido: los errores **no** nombran el campo `description` de
`crearSinonimoSchema`, sino `(cuerpo)`, porque con `express.json()` el cuerpo multipart llega
**`undefined`** y zod falla en la raiz del `z.object`. Es el mismo esquema y el mismo pipe; solo falla
un nivel mas arriba de lo previsto.

**3. La base se apago** al terminar: `docker compose down -v`.

## La prueba nueva

| Criterio | `it()` | Archivo | Nivel |
|---|---|---|---|
| 2 | `las rutas de importacion se declaran antes de la ruta por id` | `src/tariffs/tariffs.controller.spec.ts` | A |

Registrada asi en el `tdd_contract` de la feature #6 (entrada **T30**, `criterio: 2`), con el texto
exacto del `it()` y su archivo, para que el CHECK 3c la case en disco.

Afirma sobre los **metadatos reales de las rutas** del controlador —`Reflect.getMetadata(PATH_METADATA,
...)` sobre `Object.getOwnPropertyNames(TariffsController.prototype)`, con el ayudante `rutaDe` que ya
existia—, **no** sobre una constante del propio codigo. Es el precedente de T21, y por eso prueba algo:
si alguien vuelve a bajar `@Post('import')` o `@Post('import/synonyms')`, el metadato cambia de
posicion y la prueba cae.

Fija **las dos** rutas de importacion, no solo la que fallaba: `import` a secas se salva hoy nada mas
porque no existe ningun `@Post(':id')`, y el dia que alguien lo agregue cae con la misma.

## Evidencia RED

Salida **literal** de Jest, con la prueba escrita y **sin haber tocado una linea del controlador**.
Comando:

```
node --experimental-vm-modules node_modules/jest/bin/jest.js src/tariffs/tariffs.controller.spec.ts
```

```
FAIL src/tariffs/tariffs.controller.spec.ts
  ● TariffsController - autorizacion declarada › las rutas de importacion se declaran antes de la ruta por id

    expect(received).toBeLessThan(expected)

    Expected: < 8
    Received:   10

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:190:37)

Test Suites: 1 failed, 1 total
Tests:       1 failed, 24 passed, 25 total
Snapshots:   0 total
Time:        3.988 s, estimated 9 s
Ran all test suites matching src/tariffs/tariffs.controller.spec.ts.
```

El rojo dice **exactamente** el defecto, con numeros: `:id/synonyms` esta en la **posicion 8** de la
lista de rutas declaradas y `import` en la **10**. La prueba exige que las de importacion vayan antes,
y hoy van despues.

## El arreglo

`src/tariffs/tariffs.controller.ts`: `@Post('import')` y `@Post('import/synonyms')` se movieron
**arriba** de `@Post(':id/synonyms')`, con un comentario que dice por que —el mismo motivo que ya
estaba escrito para `@Get('search')` y `@Get('export')`— y que nombra la prueba que lo fija, para que
nadie los vuelva a bajar.

**No se cambio nada mas.** Ni la logica de esos endpoints, ni un decorador, ni el esquema de zod. El
movimiento es puro reordenamiento de los dos metodos: mismos decoradores, mismas firmas, mismos
cuerpos, misma documentacion de Swagger. `crearSinonimoSchema` quedo intacto y `agregarSinonimo`
tambien.

| Archivo | Accion | Descripcion |
|---|---|---|
| `src/tariffs/tariffs.controller.spec.ts` | ampliado | La prueba nueva, despues de T21 y con su mismo estilo: `rutaDe` sobre los metadatos reales de las rutas. |
| `src/tariffs/tariffs.controller.ts` | corregido | Los dos metodos de importacion movidos arriba de la ruta `:id/synonyms`, con el comentario del por que. |
| `feature_list.json` | modificado | Entrada T30 en el `tdd_contract` de la feature #6 (`criterio: 2`, nivel A). La feature sigue en `status: "green"`. |
| `docs/verifications.md` | modificado | §4: renglon del historico con la cobertura remedida. **Ningun piso se bajo.** |
| `progress/impl_exportacion_a_excel.md` | ampliado | Esta seccion. Las fases RED y GREEN anteriores quedaron tal cual. |
| `progress/current.md` | modificado | Que esta vuelta existio y por que. |

Orden de declaracion que queda: `/` · `search` · `export` · `:id` · `:id/path` · `/` · `:id` · `:id` ·
`import` · `import/synonyms` · `:id/synonyms` · `:id/synonyms/:synonymId`.

## Verificacion — con el comando exacto y su resultado

> **`pnpm run <script>` sigue bloqueado** en esta maquina (pnpm 12 rechaza `better-auth@1.7.4` por
> `minimumReleaseAge`). No se instalo nada, no se tocaron `pnpm-workspace.yaml`, `.npmrc` ni
> `pnpm-lock.yaml`, no se reintrodujo `minimumReleaseAgeExclude` y **no se parcheo
> `scripts/harness/verify.mjs`**. Las herramientas se corrieron **directo**, que es lo que los scripts
> de `package.json` invocan.

| Que | Comando exacto | Resultado |
|---|---|---|
| Pruebas + cobertura | `node --experimental-vm-modules node_modules/jest/bin/jest.js --coverage` | **247/247 en verde, 19/19 suites.** Cobertura **86.91 / 86.05 / 76.66 / 68.62** |
| Lint | `node_modules/.bin/eslint . --max-warnings=0` | **exit 0, 0 hallazgos** |
| Typecheck `src/` | `node_modules/.bin/tsc --noEmit -p tsconfig.json` | **exit 0** |
| Typecheck `test/` | `node_modules/.bin/tsc --noEmit -p test/tsconfig.json` | **exit 0** |
| Compilacion | `node_modules/.bin/nest build` | **exit 0** |
| **Nivel B** | **`node scripts/e2e-docker.mjs`** | **16/16 en verde, B11 incluida** |
| Gate | `node scripts/harness/verify.mjs` | `[FAIL]` con **1 solo error: el CHECK 5**, que invoca `pnpm run build` por dentro. Todo lo demas en `[OK]` |

### Cobertura contra el piso — ningun piso se bajo

Piso vigente leido de `feature_list.json → rules.cobertura_minima` y de `docs/verifications.md` §4 en
el momento de cerrar, no de memoria: **83 / 82 / 73 / 65**.

| Metrica | Piso | Medido | Holgura |
|---|---|---|---|
| Lineas | 83 | **86.91** | +3.91 |
| Sentencias | 82 | **86.05** | +4.05 |
| Funciones | 73 | **76.66** | +3.66 |
| Ramas | 65 | **68.62** | +3.62 |

Por encima del piso en las cuatro. La cobertura **no se movio** respecto de la fase GREEN: la prueba
nueva afirma sobre metadatos de rutas de codigo que ya estaba cubierto, y el arreglo no agrega ni
quita una sola linea ejecutable. Holgura **menor que los 5 puntos** que `docs/verifications.md` §4 fija
como disparador, asi que **el trinquete no se dispara y no se subio ningun piso** — ni se bajo. El
CHECK 6b lo confirma: `[OK] Cobertura sobre el minimo`.

### El Nivel B, que es la que importa

Es la corrida que destapo el defecto, asi que es la que lo cierra. Resumen literal de Jest:

```
Test Suites: 1 passed, 1 total
Tests:       16 passed, 16 total
Snapshots:   0 total
Time:        5.485 s, estimated 6 s
Ran all test suites.
==> docker compose down -v
```

**16 de 16**, contra las 15 de 16 de antes del arreglo. En el log de la corrida **ya no aparece**
`POST /api/tariffs/import/synonyms -> 400: Validacion fallida`. La base desechable se apago con
`docker compose down -v` (lo hace el propio script cuando se invoca sin `--keep`).

### Advertencias de deuda y el Nivel A

**0 == baseline 0**, leido de `docs/verifications.md` §4. El gate lo confirma:
`[BASELINE] 0 advertencias de deuda == baseline 0`.

**El Nivel A NO se declara cumplido.** `node scripts/harness/verify.mjs` sigue en `[FAIL]` por **un
solo error**, el **CHECK 5**, que invoca `pnpm run build` por dentro y muere en la politica de
`minimumReleaseAge` de pnpm. No hay ningun error de compilacion: `nest build` da exit 0. Los checks
5b, 5c, 6 y 6b quedaron en `[OK]`, igual que los de estructura, toolsets, trazabilidad y evidencia
RED. La advertencia de entorno (Node 24.20.0 contra el 24.21.0 de `.nvmrc`) es preexistente y no la
introdujo esta vuelta.

---

## Nivel B — estado ACTUALIZADO el 2026-09-11

Esta es la tabla vigente y sustituye, en lo que respecta al estado de cada caso, a las dos de arriba.

| | Que comprobar | Estado |
|---|---|---|
| **B11** | Ida y vuelta completa contra PostgreSQL real: exportar lo sembrado, volver a subir el **mismo archivo** a `/api/tariffs/import` y a `/api/tariffs/import/synonyms`, y verificar que `count(tariffs)` y `count(synonyms)` no cambian y que `arancelesCreados` y `sinonimosCreados` son `0`. **Es el criterio 2 entero** | **EJECUTADA el 2026-09-11** con `node scripts/e2e-docker.mjs` contra el PostgreSQL desechable de `compose.yaml`. **En verde.** Es la que destapo el defecto del orden de rutas: fallaba con 400 "Validacion fallida" y pasa desde que las rutas de importacion se declaran antes de la ruta por id |
| **B12** | Que el envoltorio estandar **no** aparece en la cadena real de Express: los dos primeros bytes del cuerpo son `PK` | **EJECUTADA el 2026-09-11**, misma corrida. **En verde** |
| **B13** | **403 para un `client`** en la cadena real de guards (T20 solo prueba que el decorador esta puesto) | **EJECUTADA el 2026-09-11**, misma corrida. **En verde**: el log de la corrida muestra `GET /api/tariffs/export -> 403: Tu rol no tiene permiso para esta operacion` |
| **B14** | **Memoria acotada con los 11,306 aranceles reales**, incluido el indice de la decision 3 de la fase GREEN: exportar con `--max-old-space-size` acotado y medir el RSS | **EJECUTADA el 2026-09-11** contra el PostgreSQL desechable de `compose.yaml`, cargado a proposito con los 11,306 reales. **En verde: el criterio 3 QUEDA COMPROBADO.** Con el monton acotado a 64 MB el arbol completo sale en 697,555 bytes y 692.7 ms, con +4.1 MB de monton y +7.9 MB de RSS sobre el reposo. El detalle completo esta abajo, en [B14 — EJECUTADA el 2026-09-11](#b14--ejecutada-el-2026-09-11) |
| **B15** | Que el `.xlsx` abre en Excel/LibreOffice sin aviso de archivo dañado | **PENDIENTE.** Manual, una vez |
| **B16** | Que el front recibe el nombre del archivo: depende de `exposedHeaders` (ya puesto en `main.ts`) y de si descarga con `fetch` o con `<a href>` | **PENDIENTE.** Manual, coordinado con la sesion de `arancode-web` |

**B11, B12, B13 y —desde la corrida de la seccion final de este documento— B14 pasan de *declaradas* a
EJECUTADAS y en verde.** **B15 y B16 siguen pendientes y no se declaran cumplidas:** las ejecuta
Kevin o quien cierre la feature; B16 se coordina con la sesion del front.

## Acoplamientos revisados — esta vuelta

| # | Como se respeto |
|---|---|
| **#9** No hay `ValidationPipe` global | Es el acoplamiento que **produjo** el sintoma: el pipe de `agregarSinonimo` es por endpoint, y al capturar la peticion equivocada rechazo un cuerpo multipart que no era para el. El arreglo es de enrutamiento; **el pipe y el esquema quedaron intactos** |
| **#8** `HttpExceptionFilter` global | Es lo que hizo legible el diagnostico: el texto `Validacion fallida` con `resource.errors` solo sale cuando el mensaje llega como **arreglo**, y eso solo lo produce `ZodValidationPipe`. No se toco el filtro |
| **#17 / #18** Guards por DI y su orden | **Sin cambios.** El `@UseGuards(SessionGuard, RolesGuard)` del controlador y el `@Roles(UserRole.Admin)` de los dos endpoints de importacion viajaron con sus metodos, sin tocarse. El bloque de autorizacion declarada del spec sigue en verde, incluidos los dos casos de `it.each` que exigen `[admin]` en `importarAranceles` e `importarSinonimos` |
| **#5** `synchronize: false` | **No aplica: no se toco el esquema.** |

## Que queda

1. **`pnpm run harness:verify`** en cuanto se levante el bloqueo de pnpm. Es lo unico que le falta al
   Nivel A; el CHECK 5 es el unico `[ERR]` y su causa es la politica de pnpm, no el codigo.
2. **B15 y B16.** **B14 ya se ejecuto** (seccion final de este documento) y el criterio 3 quedo
   comprobado.
3. **Reviewer.** La feature sigue en `green`; **no se marco `done`**.

---
---

# B14 — EJECUTADA el 2026-09-11

**Veredicto: el criterio 3 de `acceptance` — *"La exportación no carga los 11,306 registros en memoria
de golpe"* — QUEDA COMPROBADO.** Con el montón acotado a **64 MB** de generación vieja, la
exportación del árbol completo (11,306 aranceles + 2,839 sinónimos, 697,555 bytes de `.xlsx`)
respondió **200** con los bytes `PK` al frente y subió el pico de memoria del proceso **7.9 MB de RSS
y 4.1 MB de montón** sobre el estado de reposo — contra los **+51.5 MB de montón** que cuesta
*materializar ese mismo libro* en memoria, medido en la misma máquina y con la misma librería.

Corrida **únicamente** contra el PostgreSQL **desechable** de `compose.yaml` (nace vacío, datos en
`tmpfs`). **Ninguna variable de conexión se apuntó a otro host:** `DB_HOST=127.0.0.1` y el puerto que
publica el propio contenedor. Al terminar se apagó y se borró; la verificación está en §7.

## 1. La base desechable y los conteos reales

El paso de conversión (`db:convertir`) **no hizo falta y no existe en este repositorio**: su script
vive en el repo de migración, y el **volcado ya convertido** estaba en disco, en
`_historico-migracion/api/sql/salida/003-datos.sql` (3,031,440 bytes). Se copió al lugar que
`scripts/db/cargar.mjs` espera —`sql/salida/003-datos.sql`, que `.gitignore` excluye por su regla de
negación por omisión (`git check-ignore -v` lo confirmó: `.gitignore:34:/sql/salida`)— y **se borró al
terminar**: trae correos y hashes reales de personas, y no se deja una segunda copia en el árbol de
trabajo.

```
docker compose up -d --wait db          # con DB_USER/DB_PASS/DB_NAME/DB_PORT de compose.yaml
node scripts/db/cargar.mjs              # SIN --sin-datos: esquema + los 11,306 + indices
```

Salida de la verificación de `db:cargar`, comparada contra lo que la bitácora ya registraba para la
carga completa (nota de la feature #1 en `feature_list.json`, leída del archivo y no de memoria):

| Tabla | Cargado hoy | Bitácora de la carga completa |
|---|---|---|
| `tariffs` | **11,306** | 11,306 ✅ |
| `tariffs` con `parent_id` | **11,207** | 11,207 ✅ |
| `synonyms` | **2,839** | 2,839 ✅ |
| `auth_user` / `auth_account` | **8** / 8 | 8 ✅ |
| `searches` | **354** | 354 ✅ |

**Cuadra renglón por renglón.** La carga tardó 1.6 s, y `db:cargar` confirmó además que la búsqueda
sin acentos quedó operativa (`"CRUSTACEOS"` encuentra 15 aranceles), que es lo que dice que los
índices GIN y `arancode_normalizar` están puestos.

Dos conteos más, medidos por SQL para sostener la medición: **4,289** aranceles con `dai` nulo —o sea
que la celda vacía que fija T8 se ejercita 4,289 veces con datos reales— y **99** capítulos de
nivel 1.

**Administrador:** las contraseñas de los 8 usuarios reales no se conocen y no se intentó
averiguarlas. Se sembró **por SQL** un administrador de prueba con prefijo `b14-arancode` —el mismo
patrón de `test/app.e2e-spec.ts`: hash bcrypt de costo 10 con prefijo `$2y$`— que murió con la base.
Por eso `auth_user` quedó en 9 durante la medición.

## 2. El tope de montón: **64 MB**, y por qué ése

`node --max-old-space-size=64`. La elección **se midió**, no se estimó:

| Tope | Qué pasó |
|---|---|
| *(sin tope)* | `heap_size_limit` = **4,288 MB** en esta máquina. Es la referencia: 64 MB es el **1.5 %** |
| **32 MB** | **La aplicación NO arranca.** `FATAL ERROR: Reached heap limit Allocation failed` a los ~2.3 s, durante la carga de módulos: nunca llega a mapear rutas |
| **48 MB** | **Tampoco arranca.** Mismo `FATAL ERROR` en el arranque |
| **64 MB** | **Arranca y sirve.** `GET /api/` → 200. Es el tope elegido |
| 128 MB | Arranca y sirve. Se corrió también, como contraste (§3) |

64 MB es entonces **el escalón más bajo en el que la aplicación arranca**: por debajo no es que la
exportación falle, es que NestJS + TypeORM + better-auth + el documento de Swagger no caben. Es justo
lo que pedía el paso 3 del procedimiento: holgadamente menor que el costo de materializar, y
suficiente para arrancar. **No hubo que subir el tope por razones ajenas a la exportación.**

⚠️ **Matiz medido, no supuesto, y hay que decirlo:** `--max-old-space-size=N` acota la **generación
vieja**, no el montón entero. En este Node (24.20.0) `v8.getHeapStatistics().heap_size_limit` resulta
**N + 192 MB** —comprobado para 48, 64, 96, 128, 192, 256 y 512—, así que con `=64` el límite
reportado es **256 MB** y `heapTotal`/`heapUsed` pueden pasar de 64 MB legítimamente. Por eso la
medición **no se apoya en el número del tope**, sino en el **delta del pico** contra el reposo y en el
contraste contra lo que cuesta materializar.

**Lo que costaría materializar todo, medido:** releer ese mismo `.xlsx` con `libro.xlsx.load(...)`
—la API del importador, que **no** hace streaming y arma el grafo Row/Cell completo de las 14,145
filas— cuesta **+50.0 a +51.5 MB de montón** (cuatro corridas: +51.9, +51.4, +51.5, y +50.0 con el
tope de 64 puesto también al lector). Es la contraparte exacta de lo que el criterio 3 prohíbe al
escribir, y es **doce veces** lo que cuesta la exportación en streaming.

## 3. Las mediciones

Aplicación **compilada** (`node_modules/.bin/nest build`, exit 0) contra la base desechable, con
`NODE_ENV=test` y `DB_HOST=127.0.0.1`.

| | Árbol completo | Rama (`rootId=84`, capítulo 84) |
|---|---|---|
| Estado | **200** | **200** |
| Primeros dos bytes | **`PK`** | **`PK`** |
| `Content-Type` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` | igual |
| `Content-Disposition` | `attachment; filename="arancode-completo-2026-09-11.xlsx"` | `attachment; filename="arancode-rama-84-2026-09-11.xlsx"` |
| `Content-Length` | **no declarado** (`Transfer-Encoding: chunked`) | **no declarado** (chunked) |
| **Tamaño** | **697,555 bytes** (0.67 MB) | **71,570 bytes** (0.07 MB) |
| **Tiempo total** | **692.7 ms** | **99.9 ms** |
| Tiempo a las cabeceras | 25.6 ms | 27.4 ms |
| **Pico de RSS sobre el reposo** | **+7.9 MB** (pico absoluto 125.6 MB) | **+1.7 MB** (122.1 MB) |
| **Pico de montón (`heapUsed`) sobre el reposo** | **+4.1 MB** (pico absoluto 60.7 MB) | **+2.2 MB** (58.1 MB) |
| `heapTotal` sobre el reposo | +6.0 MB | +6.0 MB |

Reposo del proceso, tras `global.gc()` y antes de pedir la exportación: **RSS 117.8 MB · `heapUsed`
56.6 MB · `heapTotal` 59.8 MB**.

**El tamaño es reproducible:** dos corridas independientes (tope 64 y tope 128) produjeron
**exactamente 697,555 y 71,570 bytes**. Los archivos difieren en bytes sólo por la marca de tiempo
que el zip guarda dentro.

**Corrida de contraste con tope de 128 MB**, mismo árbol completo: 200, `PK`, **697,555 bytes**,
**681.9 ms**, y el pico de RSS del proceso pasó de 184.6 MB (arranque) a **195.3 MB** —o sea **+10.8
MB** por la exportación—, con el pico de `heapUsed` **sin moverse** del que ya había dejado el
arranque (92.4 MB). Dos topes distintos, el mismo orden de magnitud: la exportación cuesta una decena
de MB, no un catálogo.

### Cómo se midió la memoria, y por qué es confiable

Dos fuentes independientes, y **coinciden**:

1. **`process.memoryUsage()` muestreado cada 25 ms dentro del propio proceso.** Un *lanzador* que vive
   **fuera del repositorio** (en el directorio temporal de la sesión) arranca el muestreo y luego hace
   `require()` de `dist/main.js`: el proceso medido **es la aplicación compilada**, con el
   `--max-old-space-size` que pedía el procedimiento, y **no se tocó una línea de código de
   producción** para exponer nada. El pico se vuelca a un JSON en cada muestra, así que sobrevive a
   que se mate el proceso. La variante con `--expose-gc` fuerza una recolección completa y
   **reinicia el pico** justo antes de la petición: por eso el delta de la tabla es el costo de **la
   exportación** y no la basura del arranque de NestJS.
2. **El contador del sistema operativo, `PeakWorkingSet64`** (`Get-Process`), que es el pico **exacto
   que lleva el kernel**: sin muestreo, y sin poder perderse un picacho.

| Corrida | RSS pico muestreado | `PeakWorkingSet64` | Diferencia |
|---|---|---|---|
| Tope 64 MB (pid 4216) | 172.8 MB | **173.2 MB** | 0.4 MB |
| Tope 128 MB (pid 13356) | 195.3 MB | **196.1 MB** | 0.8 MB |

Ésa es la razón para creerle al muestreo: un muestreador de 25 ms **podría** perderse un pico, el
contador del kernel no puede — y los dos dan lo mismo dentro de 1 MB.

### El comando exacto

```
# 1. base desechable (nace vacia, tmpfs)
DB_USER=postgres DB_PASS=solo-local DB_NAME=arancode DB_PORT=5432 \
  docker compose up -d --wait db

# 2. esquema + los 11,306 reales + indices
DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASS=solo-local DB_NAME=arancode \
  node scripts/db/cargar.mjs

# 3. compilar y arrancar con el monton acotado
node_modules/.bin/nest build
NODE_ENV=test PORT=3013 DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASS=solo-local \
  DB_NAME=arancode AUTH_SECRET=<el valor local de compose.yaml> \
  AUTH_BASE_URL=http://127.0.0.1:3013 CORS_ORIGINS=http://localhost:5173 \
  node --expose-gc --max-old-space-size=64 <lanzador>
  # el lanzador solo muestrea y hace require('dist/main.js'):
  # equivale a `node --max-old-space-size=64 dist/main.js`

# 4. sesion de administrador y exportacion medida (cliente fuera del repo, con fetch)
#    GET /api/tariffs/export            -> arbol completo
#    GET /api/tariffs/export?rootId=84  -> una rama

# 5. relectura del archivo con la API del importador
node <verificador>   # new ExcelJS.Workbook(); await libro.xlsx.load(bytes)

# 6. apagar y borrar
docker compose down -v
```

Los tres scripts auxiliares (lanzador, cliente de medición y verificador) viven en el directorio
temporal de la sesión y **no se agregaron al repositorio**: `git status` no reporta ni uno.
`pnpm run <script>` **sigue bloqueado** en esta máquina (pnpm 12 rechaza `better-auth@1.7.4` por
`minimumReleaseAge`), así que todo se corrió con `node` y `node_modules/.bin/` directo. **No se
instaló nada** y **no se tocaron** `pnpm-workspace.yaml`, `.npmrc` ni `pnpm-lock.yaml`.

## 4. El archivo sirve: se relee y las filas cuadran con la base

`new ExcelJS.Workbook()` + `await libro.xlsx.load(bytes)`, que es **la misma API del importador**:

| | Árbol completo | Base | Rama 84 | Base |
|---|---|---|---|---|
| Hojas, en orden | `["Aranceles","Sinonimos"]` | — | `["Aranceles","Sinonimos"]` | — |
| `Aranceles`: `rowCount` | 11,307 | — | 882 | — |
| `Aranceles`: **filas de datos** | **11,306** | **11,306** ✅ | **881** | **881** ✅ |
| `Sinonimos`: `rowCount` | 2,840 | — | 355 | — |
| `Sinonimos`: **filas de datos** | **2,839** | **2,839** ✅ | **354** | **354** ✅ |
| Se releyó en | 364 ms | — | 87 ms | — |

Los conteos de la base se tomaron por SQL en el momento: `count(*) from tariffs` = 11,306 y
`count(*) from synonyms` = 2,839; para la rama, `replace(code,'.','') LIKE '84%'` = 881 y sus
sinónimos = 354. **No hay una sola fila de diferencia: no sobra ni falta ninguna. No hay defecto que
reportar por este lado.**

**Los encabezados son los que el importador reconoce**, comprobado contra `mapearColumnas` de
`src/tariffs/tariff-import.service.ts` (leído del código, no de memoria):

- Hoja `Aranceles`: `code · description · dai · level · parentCode · externalReference · isActive`.
  Los tres primeros son exactamente los alias que el importador busca.
- Hoja `Sinonimos`: `code · description · tariffDescription · isActive`.
- Y lo que importa del lado negativo: **ninguna** columna informativa colisiona con un alias. Los
  alias son `code: [code, codigo, arancel, partida]`,
  `description: [description, descripcion, sinonimo, termino, nombre]` y
  `dai: [dai, arancel dai, porcentaje, tasa]`; `level`, `parentCode`, `externalReference`, `isActive`
  y `tariffDescription` no están en ninguna lista. De ahí que la tercera columna de la hoja de
  sinónimos se llame `tariffDescription` y **no** `nombre`, que sí habría sido leída como el sinónimo.

## 5. La rama, para tener la comparación — y lo que revela

| | Filas de datos | Tamaño | Tiempo | Pico de RSS | Pico de `heapUsed` |
|---|---|---|---|---|---|
| Rama `rootId=84` | 881 + 354 | 71,570 B | **99.9 ms** | +1.7 MB | +2.2 MB |
| Árbol completo | 11,306 + 2,839 | 697,555 B | **692.7 ms** | +7.9 MB | +4.1 MB |
| Proporción | **×12.8 filas** | ×9.7 | ×6.9 | ×4.6 | **×1.9** |

Este renglón es el que **cierra la advertencia que la fase GREEN escribió sin adornos** en su decisión
3: el índice que la primera pasada deja para la hoja de sinónimos tiene una entrada por arancel y
**no es una cota constante**. Aquí se ve medido: 12.8 veces más filas cuestan **1.9 veces** más
montón, o sea unos **2 MB atribuibles al índice** con los datos de hoy — el orden de magnitud que la
decisión 3 anticipó (≈1 MB de código y descripción, más el sobrecosto de objetos). Crece, sí, y crece
**muy por debajo** de las filas: con el catálogo de hoy son 2 MB sobre un proceso de 118 MB. Queda
**medido y acotado**, que es lo que faltaba, y **no cambia el veredicto**.

## 6. Veredicto

**El criterio 3 QUEDA COMPROBADO.** Con los 11,306 aranceles reales y el montón acotado a 64 MB —el
escalón más bajo en el que la aplicación arranca—, la exportación del árbol completo entrega un
`.xlsx` de 697,555 bytes, válido y completo (11,306 + 2,839 filas, exactamente las de la base), en
692.7 ms, y su costo de memoria es de **+4.1 MB de montón y +7.9 MB de RSS**: una decena de MB, no un
catálogo. Materializar el mismo libro cuesta **+51.5 MB**. **La exportación no carga los 11,306
registros en memoria de golpe.**

**Defectos encontrados: ninguno.** No hay discrepancia entre la base y el archivo, ni en el árbol
completo ni en la rama. Lo único que esta corrida cambia del documento es que la salvedad de la
decisión 3 pasa de *advertencia sin número* a **medida y acotada** (§5).

## 7. La base desechable se apagó y se borró

```
docker compose down -v
```

Salida literal: `Container arancode-api-db-1 Stopping / Stopped / Removing / Removed` y
`Network arancode-api_default Removing / Removed`. **Verificado después, no supuesto:**

| Comprobación | Resultado |
|---|---|
| `docker ps -a --filter name=arancode` | **vacío** — no queda contenedor |
| `docker volume ls --filter name=arancode` | **vacío** — no queda volumen (los datos vivían en `tmpfs`) |
| `docker network ls --filter name=arancode` | **vacío** — no queda red |
| Los dos procesos de la aplicación | terminados; los puertos 3010 y 3013 ya no responden |
| Copia del volcado | `sql/salida/003-datos.sql` **borrada**, y `sql/salida/` también. El original en `_historico-migracion` quedó intacto |
| `git status --porcelain` | sólo los archivos de la feature #6 que ya estaban modificados. **B14 no dejó nada en el árbol de trabajo** |

Lo único que sigue en Docker son unos contenedores y un volumen de `inventory-api`, **ajenos a este
proyecto y preexistentes** a esta corrida: estaban ahí, detenidos desde hace meses, antes de empezar.

Advertencia de entorno preexistente, que B14 no introdujo: Node **24.20.0** contra el 24.21.0 de
`.nvmrc` — cumple la línea 24 LTS, que es el piso que el CHECK 2 exige y el que B14 necesitaba.

## 8. Qué sigue faltando del Nivel B

**B15** (que el `.xlsx` abra en Excel/LibreOffice sin aviso de archivo dañado) y **B16** (que el front
reciba el nombre del archivo). **B14 no las sustituye:** que `exceljs` relea el libro no es que Excel
lo abra sin quejarse, y el nombre de archivo depende de cómo lo descargue el front. Siguen
**pendientes**. El archivo medido aquí —697,555 bytes, `arancode-completo-2026-09-11.xlsx`— es
justamente el que sirve para B15.
