# review — #7 `el_informe_revela_los_sinonimos_que_se_borraran`

- **Feature:** #7 — *Que el `dryRun` sea lo que se firma, y que el informe declare que no puede
  anticipar los borrados.*
- **Estado revisado:** `in_review`
- **Revisor:** `reviewer` — revisión adversarial e independiente, 2026-09-18.
- **Veredicto: APROBADO.**

---

## 1. Nivel A — `pnpm run harness:verify`

Corrido por el revisor. Se verificó antes que no hubiera otro gate en marcha (el único proceso `node`
vivo era el puente de ESLint de SonarLint del editor, no una corrida del harness).

```text
== verify.mjs - gate automatico (Nivel A) ==
Raiz: C:\Users\nivek\Desktop\Arancelario\arancode-api

==> CHECK 1 - Archivos base del harness
[OK] Los 25 archivos base existen.

==> CHECK 1b - Toolset de los subagentes
[OK] Toolsets revisados: 4 agente(s).

==> CHECK 2 - Version de Node

==> CHECK 3 - feature_list.json
[OK] 7 feature(s) con estado valido (done=5, blocked=1, in_review=1).
[OK] Feature activa: #7 el_informe_revela_los_sinonimos_que_se_borraran [in_review].

==> CHECK 3b - Bandera needs_design
[OK] Todas las features estan clasificadas con needs_design.

==> CHECK 3c - Trazabilidad criterio <-> test
[OK] Criterios con contrato: 23 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.

==> CHECK 3d - Evidencia RED
[OK] 5 feature(s) tdd:true revisada(s).

==> CHECK 3e - TDD obligatorio
[OK] Todas las features son tdd:true (exentas legacy declaradas: 1).

==> CHECK 4 - Higiene de src/ y test/
[OK] 51 archivo(s) .ts de produccion sin codigo de depuracion.
[OK] 24 archivo(s) de prueba sin .only ni tests deshabilitados.

==> CHECK 5 - Compilacion (pnpm run build)
$ nest build
[OK] Build correcto.

==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.

==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 80 archivo(s) (0 errores, 0 advertencias).

==> CHECK 6 - Pruebas unitarias (jest --coverage)
Test Suites: 23 passed, 23 total
Tests:       327 passed, 327 total
Snapshots:   0 total
Time:        9.259 s
Ran all test suites.
Test results written to: coverage\harness\jest.json
[OK] Pruebas en verde: 327/327 tests, 0 suite(s) rota(s).

==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 89.21%, sentencias 88.62%, funciones 82.77%, ramas 71.31%.

[INFO] TODO/FIXME en src/ (1): src/config/env.validation.ts:4. Deben citar su contexto.
[INFO] Nivel B (NO lo prueba este script): comportamiento contra PostgreSQL real, el ciclo completo de sesion de better-auth (alta de cookie, revocacion, hash bcrypt con prefijo 2y), la carga del esquema y de los 11,306 aranceles, la coherencia de la jerarquia parent_id/level, la importacion de Excel, y el contrato publicado en /api/docs. Se DECLARA en progress/impl_<name>.md; no se sustituye. Ver docs/verifications.md.
[WARN] (entorno) Node 24.20.0: cumple la linea 24 LTS pero .nvmrc acuerda 24.21.0. Actualiza el parche para trabajar con la misma version que el resto del equipo y que CI.

[BASELINE] 0 advertencias de deuda == baseline 0.

[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

**Advertencias de deuda:** 0. Coincide con el baseline vigente **leído de `docs/verifications.md` §4**
(no de memoria): 0 advertencias de deuda. La única advertencia es de **entorno** (parche de Node) y no
cuenta. **Ninguna advertencia nueva.**

**Cobertura vs. piso.** Piso leído de `docs/verifications.md` §4 y de `feature_list.json → rules`:
**85 / 84 / 78 / 67**. Medido: **89.21 / 88.62 / 82.77 / 71.31**. Holgura **4.21 / 4.62 / 4.77 /
4.31** — por debajo de 5 en las **cuatro** métricas, así que el trinquete **no sube**, y ningún piso
bajó (los cuatro son idénticos a los del renglón anterior del histórico). El criterio se aplicó bien.

---

## 2. Disciplina TDD

**Evidencia RED — presente y creíble.** `progress/impl_…md` §4.1 trae la salida literal de Jest con
**los dos archivos de la batería en `FAIL`** y 4 pruebas caídas, y §4.2 el mismo rojo en el compilador
(`TS2353: 'confirmed' does not exist in type …`), que es lo que corresponde cuando el tipo sale del
propio esquema de zod. Los fallos son del criterio, no de otra cosa: Swagger sin una palabra sobre el
límite, el contrato aceptando `dryRun: false` sin confirmación, y el servicio **aplicando y devolviendo
el resultado** en vez de rechazar el lote.

**La mutación del criterio 2 — creíble.** El criterio 2 es de **preservación** y nace verde; su rojo se
demostró rompiendo el paso 6 de `aplicarEnTransaccion`
(`tariffId: item.targetTariffId` → `tariffId: item.tariffId`), que es exactamente la clase de error que
dejaría de ver la colisión que el propio lote se crea. La prueba del criterio cayó. Dos precisiones que
el revisor verificó y que no le restan validez:

- La prueba cayó por el invariante de producción (`afirmarInvariantes`, *"sinonimos 501 en vez de
  502"*), no por su propio `expect`. Se reconstruyó la aritmética: con la mutación `choca` nunca se
  cumple, así que `borradosPorDuplicado` pasa de 1 a 0 y el esperado sube a 502. Es decir, **el
  invariante saltó precisamente porque el conteo del criterio cambió**, y el `expect` del test
  (`expect(ensayo.skippedDuplicateSynonyms).toBe(1)`, `tariff-synonym-cleanup.service.spec.ts:1122`) habría fallado
  igual. La demostración se sostiene.
- **El código de producción quedó idéntico tras restaurar**, verificado por `git diff HEAD --` sobre
  `src/tariffs/tariff-synonym-cleanup.service.ts`: el diff son **solo líneas `+`**, cero líneas `-`.
  El paso 6 es byte a byte el del commit anterior.

**`red_modo: nuevo`** es la clasificación correcta: la batería falló en disco. El criterio de
preservación se declara aparte y su mutación se documenta, que es lo que exige `CHECKPOINTS.MD`.

**Trazabilidad (CHECK 3c) — verificada por grep, no por confianza.** Los 7 renglones de
`tdd_contract` (4 criterios, 6 en Nivel A + 1 en Nivel B) existen con el **texto literal** de su `it()`
en el archivo declarado. El gate lo confirma: *23 en Nivel A verificados en disco, 1 en Nivel B, 0 sin
cobertura*.

**Los tests prueban resultado.** Ninguno se conforma con que la llamada no truene:
`…spec.ts:1122-1124` afirma `skippedDuplicateSynonyms === 1`, `reassignedSynonyms === 1` y que la
transacción revirtió; `…spec.ts:1156-1158` afirma `ConflictException`, reversión **y** que
`aranceles.update` no se llamó; `tariffs.controller.spec.ts:410-412` afirma los tres resultados de
`safeParse` (rechaza sin confirmar, acepta confirmando, rechaza confirmando un ensayo).

**Higiene.** Sin `any`, sin `as jest.Mock`, sin `eslint-disable` nuevos (el único del repositorio sigue
siendo `src/auth/password-reset.ts:160`, con motivo escrito), sin `.only`, sin `console.log` ni TODO
nuevos. Mocks tipados.

---

## 3. Lo que se verificó con dureza

### A. La reversión del enfoque anterior — **limpia**

Grep sobre `src/`, `test/`, `docs/` y `sql/`: **cero** apariciones de `duplicateSynonymsOnParent` y de
`withDuplicateSynonyms`. Las únicas de `synonymRowsToDelete` son las del **campo nuevo de
confirmación** (`confirmacionLimpiezaSchema`, `tariff-cleanup.dto.ts:70`), que es entrada, no salida.
El resumen del informe (`resumenCandidatosSchema`, `tariff-cleanup.dto.ts:190-203`) **no publica ningún
campo** que prometa el número, y la consulta del informe
(`tariff-synonym-cleanup.service.ts:700-740`) volvió a ser un `SELECT` sin la subconsulta. En
`docs/verifications.md:147` sobrevive el renglón del histórico, que es un registro de una medición que
sí ocurrió, no código vivo. **No hay ningún número que mienta en la firma.**

### B. La confirmación exigida (criterio 3) — **el corazón, y está sano**

- **Un solo esquema de zod.** `tariff-cleanup.dto.ts:76-122`: `confirmed` es opcional en la forma y la
  regla vive en un `superRefine` del **mismo** esquema — obligatorio con `dryRun: false`, prohibido con
  `dryRun: true`. Sale por `@Body(new ZodValidationPipe(aplicarLimpiezaSchema))`
  (`tariffs.controller.ts:260`) y el pipe lanza `BadRequestException` → **400 en el borde**
  (`src/common/pipes/zod-validation.pipe.ts:41`).
- **Dentro de la transacción, e impide el COMMIT de verdad.** `afirmarConfirmacion` se llama en el
  **paso 8b**, `tariff-synonym-cleanup.service.ts:521-531`, dentro de `aplicarEnTransaccion`, que corre
  entera bajo `this.dataSource.transaction(...)` (`:205-207`). Lanza `ConflictException`
  (`:882-914`); la excepción se propaga fuera del callback y TypeORM revierte. No registra y sigue: se
  lanza. El Nivel B lo confirma contra el motor: tras el 409, `synonym_cleanup_batches` quedó en **0**
  — ni el renglón del lote, que se escribe antes en la misma transacción, sobrevivió.
- **Se compara contra lo MEDIDO.** `:527-530` pasa `skippedDuplicateSynonyms` (acumulado tras recorrer
  el lote entero) y `borrado.affected` (lo que el `DELETE` informó), no `dto.items.length`. No es
  teatro.
- **El mensaje no filtra nada.** `:907-912` arma el texto con etiquetas en español y **números**:
  ninguna descripción, ningún id. Es lo que viaja al cliente y al archivo rotado de Winston.

### C. El acoplamiento `dryRun` ↔ `apply` real — **verificado en el código**

Los dos llaman a **la misma** `aplicarEnTransaccion` (`:206`). La única diferencia es la
`ReversionDeEnsayo` que se lanza **después** de que el método terminó (`:207-208`) y se atrapa afuera
para devolver los conteos (`:221-231`). No hay ninguna rama `if (dryRun)` dentro del cálculo. Por eso
el número que el ensayo devuelve es el que la aplicación real vuelve a medir, y la confirmación
significa algo.

### D. El criterio 1 — **declarado, y con el porqué**

- Comentario del esquema de zod: `tariff-cleanup.dto.ts:165-189`. Dice el **qué** (*"no puede anticipar
  … y por eso no publica ningún campo que lo prometa"*) y el **porqué** medido: las colisiones las
  produce el propio lote al avanzar, 68 destinos para 158 candidatos, hasta 13 por destino, aislado 0 /
  juntos 106.
- Swagger: `tariffs.controller.ts:212-219`, *"LIMITE DECLARADO … El motivo esta medido: las colisiones
  las produce EL PROPIO LOTE al avanzar. Varios candidatos comparten destino (68 destinos para los 158
  …)"*. **Dice el porqué, no sólo el qué**, y remata señalando al `dryRun` como única fuente.
- La prueba afirma sobre el metadato real de `@ApiOperation` (`tariffs.controller.spec.ts:373-377`,
  `385-391`), que es lo que se publica en `/api/docs`. Un JSDoc no existe en runtime y por eso no se
  afirma sobre él: el criterio lo reconoce y lo reparte bien entre prueba y lectura.

### E. El criterio 4 y el resto

- **El informe sigue siendo lectura pura.** `informe()` (`:148-171`) no abre transacción ni llama a
  `save`/`update`/`delete`. La prueba de la #2 que lo fija sigue viva, sin tocar, y pasando:
  `tariff-synonym-cleanup.service.spec.ts:451-465`.
- **Autorización y rutas.** `@Roles(UserRole.Admin)` en los tres endpoints de la limpieza
  (`tariffs.controller.ts:203, 233, 267`), las tres declaradas **antes** de `@Get(':id')` (`:287`), con
  la prueba de orden viva (`tariffs.controller.spec.ts:220`).
- **Sin envoltorio propio** — los métodos devuelven el resultado del servicio; el 409 sale por el
  `HttpExceptionFilter` con un `ConflictException` de Nest, no armado a mano. DTO de salida que enumera
  lo que sale (`resultadoLimpiezaSchema`, `tariff-cleanup.dto.ts:225-239`); la entidad no sale por la
  API.
- **TypeORM 1.x:** el `DELETE` conserva su `In(ids)` ya comprobado no vacío (`:513`); no se agregó
  ningún criterio que pueda quedar vacío en runtime. No se tocó `auth.config.ts`, ni el esquema, ni
  `arancode_normalizar`, ni las columnas camelCase de better-auth.
- **El cuerpo publicado en Swagger es correcto:** el revisor generó el JSON Schema desde `dist/` y
  `confirmed` aparece con sus dos enteros (`{"confirmed":{"type":"object","properties":{…}}}`). El
  `superRefine` no rompió la conversión.

### F. Nivel B — **declarado, ejecutado y coherente; ninguno simulado**

No se volvió a correr (levanta Docker). Lo que se hizo fue **auditar la consistencia** de lo declarado
en la §12 del impl contra el código, y el resultado es que los números **cierran entre sí**:

| Comprobación | Resultado |
|---|---|
| `tariffs` 11,306 → 11,148 | −158 = los 158 candidatos retirados ✔ |
| `synonyms` 2,854 → 2,906 | +52 = 158 creados − 106 borrados, exactamente lo que exige `afirmarInvariantes` (`despues = antes + creados − borrados`) ✔ |
| 158 términos creados, 0 omitidos por duplicado | Coherente con el informe, que reporta `withCollision: 0` ✔ |
| Cubos A=72, B=86, C=0, D=0 | B=86 = `withOwnSynonyms` 86 con `withOwnChildren` 0; C=0 = `withCapturedDai` 0; D=0 = `withCollision` 0; suman 158 ✔ |
| `rollback`: 106 recreados + 66 reasignados | 172 filas de sinónimo propio; 2,906 − 158 + 106 = **2,854**, de vuelta exacto ✔ |
| `levelFiveOnLevelFive` 158 → 0 → 158 | Coherente con `before − aplicados` ✔ |
| Confirmación equivocada → 409, `synonym_cleanup_batches` en **0** | Consistente con que el renglón del lote se escribe **dentro** de la misma transacción (`:411-447`) ✔ |
| `node scripts/e2e-docker.mjs` → **21/21** | `test/app.e2e-spec.ts` tiene 22 `it()`, uno de ellos en el `describe` que sólo corre **sin** base (`:767-772`): con base son 21. Antes de esta feature eran 20/20 y entró **uno** nuevo ✔ |

**Ningún caso de Nivel B está simulado ni disfrazado de Nivel A.** `test/app.e2e-spec.ts` no contiene
un solo `jest.mock`, `jest.fn` ni doble: levanta `AppModule`, usa `supertest` contra el servidor real y
cuenta filas con `dataSource.query`. B-C6 (`:660-727`) hace las tres llamadas HTTP —ensayo, confirmación
incorrecta → **409** con los conteos de `tariffs` y `synonyms` verificados **en la base**, confirmación
correcta → **200**— y deshace el lote. B-C3, B-C4 y B-C5 se actualizaron para mandar su `confirmed`,
que es parte de este cambio y no un efecto colateral.

---

## 4. Hallazgos por criterio

| Criterio | Test que lo cubre | Resultado |
|---|---|---|
| 1 — el informe declara su límite y el porqué | `tariffs.controller.spec.ts` T1 + lectura de `tariff-cleanup.dto.ts:165-189` | **OK** |
| 2 — `dryRun` sigue reportando y es la única fuente | `tariff-synonym-cleanup.service.spec.ts` T2 (preservación, rojo por mutación) | **OK** |
| 3 — `dryRun: false` exige confirmar y rechaza el descuadre | T3a (contrato), T3b (servicio), T3c (segunda puerta) + **B-C6** ejecutado | **OK** |
| 4 — el informe sigue siendo lectura pura | T4, la prueba de la #2 sin tocar | **OK** |

## 5. Observaciones (ninguna bloquea; para la próxima vuelta)

1. **Colisión de etiqueta en el catálogo de Nivel B.** `test/app.e2e-spec.ts:660` estrena la etiqueta
   **B-C6**, que `progress/design_limpiar_aranceles_que_son_sinonimos.md:834` y
   `progress/impl_limpiar_aranceles_que_son_sinonimos.md:420` ya tenían asignada a otro caso (*"el DDL
   nuevo aplicado sobre una base existente sin romper la reejecutabilidad de `sql/001-esquema.sql`"*,
   aún pendiente). Lo mismo, de origen anterior, con **B-C5** (`app.e2e-spec.ts:586` frente a
   `design_…:833`). Hoy *"B-C6 ejecutado"* significa dos cosas distintas según el documento que se lea.
   Conviene renumerar el caso nuevo (p. ej. **B-C9**) en una vuelta de documentación.
2. **El impl se contradice consigo mismo sobre el Nivel B.**
   `progress/impl_el_informe_revela_los_sinonimos_que_se_borraran.md:404` y `:417` dicen **"PENDIENTE
   de ejecutar"** / *"Resultado: pendiente de ejecutar"*, y `:462` en adelante documenta el Nivel B
   **EJECUTADO** con 21/21. La §12 se agregó sin cerrar la §11. Además, hay **dos encabezados
   numerados `## 12`** (`:446` y `:462`).
3. **Sólo una de las dos mitades de `confirmed` es de verdad impredecible.** La guarda de
   `tariff-synonym-cleanup.service.ts:513-519` ya obliga a que `borrado.affected === dto.items.length`
   antes de llegar al paso 8b, así que `tariffsToRemove` no puede diferir del tamaño del lote que el
   propio llamador mandó. Sigue siendo un valor **medido** y sirve para detectar que se firmó el ensayo
   de *otro* lote, pero el número que esta feature existe para proteger —el único que nadie puede
   anticipar— es `synonymRowsToDelete`. No es un defecto; conviene tenerlo claro al leer el contrato.
4. **`docs/verifications.md` §5 no registra la medición de esta feature.** El hallazgo *"el campo
   estático publicaba 0 mientras el ensayo borraba 106"* es exactamente una prueba negativa y sólo
   quedó en el histórico de §4 (`:147`) y en la §2 del impl. Un renglón en §5 lo pondría donde los
   siguientes agentes lo buscan.
5. **Menor y previo a esta feature:** `docs/verifications.md:158` sigue diciendo que los casos B-C1 a
   B-C8 están *"pendientes"*, cuando B-C1, B-C3, B-C4 y B-C5 se ejecutaron el 2026-09-18.

---

## 6. Veredicto

**APROBADO.**

El gate está en `[OK]` con 0 advertencias de deuda contra un baseline de 0, 327/327 pruebas y la
cobertura por encima del piso sin que ningún piso se moviera. La reversión del enfoque anterior está
completa —no quedó ninguna referencia viva, y el informe ya no publica ningún número que no pueda
sostener—. La confirmación exigida vive en un solo esquema de zod, se comprueba **dentro** de la
transacción contra lo **medido**, e impide el `COMMIT` de verdad; el ensayo y la aplicación real
recorren el mismo camino, que es lo que hace que el número firmado signifique algo. El Nivel B está
ejecutado contra una copia desechable del catálogo real, sus números cierran entre sí y con la
aritmética del código, y ningún caso está simulado con un mock.

Las cinco observaciones son de documentación y de claridad; ninguna toca comportamiento y ninguna
justifica devolver la feature.

> **Nota de proceso:** este documento es lo único que el `reviewer` escribe. **No se tocó
> `feature_list.json`**: marcar la feature como `done` es escritura reservada al `leader`
> (`.claude/agents/reviewer.md` §Límite de escritura).
