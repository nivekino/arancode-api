# impl — #7 `el_informe_revela_los_sinonimos_que_se_borraran`

## 1. Feature y fase

- **Feature:** `#7 el_informe_revela_los_sinonimos_que_se_borraran`
- **Título vigente:** *Que el `dryRun` sea lo que se firma, y que el informe declare que no puede
  anticipar los borrados.*
- **Fase:** GREEN completada → `in_review`
- **`red_modo`:** `nuevo` — la batería **falla en disco**. El único criterio de **preservación**
  (el 2) nace verde por construcción y su rojo se demuestra por **mutación**, descrita en la
  *Evidencia RED*.
- **`needs_design`:** `false` (no dispara ningún criterio de `.claude/agents/planner.md`). Plano
  aplicable: el diseño de la feature **#2**, `progress/design_limpiar_aranceles_que_son_sinonimos.md`,
  §6.4 (ii) —`uq_synonyms_tariff_desc UNIQUE (tariff_id, description)` sobre la descripción **CRUDA**—
  y §6.8 (los `bigint` y los `numeric` llegan como *string*).
- **Origen:** ensayo del Nivel B del **2026-09-18** contra una copia desechable del catálogo real
  (11,306 aranceles). Ver `progress/impl_limpiar_aranceles_que_son_sinonimos.md` §13 y §14, y
  `docs/verifications.md` §5.

### Puerta humana — autorización explícita

- **2026-09-17** — Kevin autorizó *"avanzar de corrido"* para el ciclo completo de esta sesión.
- **2026-09-18** — Kevin **eligió este enfoque de forma directa** (*"el `dryRun` es lo que se
  firma"*), tras leer la medición que descartó el anterior.

Queda documentado aquí porque `CHECKPOINTS.MD` exige que la aprobación de la batería sea verificable,
no supuesta. El `reviewer` la valida contra este apartado.

---

## 2. Por qué se descartó el enfoque anterior — con los números medidos

El primer intento de esta feature agregaba tres campos al informe —`duplicateSynonymsOnParent` por
renglón, `withDuplicateSynonyms` y `synonymRowsToDelete` en el `summary`— calculados con una
**subconsulta sobre el estado previo** de la base. Medido contra la copia del catálogo real:

| Medición | Resultado |
|---|---|
| El informe reportaba | **0** filas de sinónimo por borrar |
| El `dryRun` sobre el **mismo lote** reportaba | **106** |
| **Un** candidato aislado | **0** colisiones (sus sinónimos se reasignan) |
| Los **158** candidatos juntos | **106** |
| Destinos distintos para los 158 candidatos | **68** |
| Candidatos apuntando al mismo destino, en el peor caso | **13** |

**Conclusión medida: las colisiones las crea el propio lote al avanzar.** Cada candidato inserta su
término en el destino y mueve ahí sus sinónimos; el siguiente candidato del mismo destino choca contra
lo que el anterior acaba de poner. `uq_synonyms_tariff_desc` la comprueba PostgreSQL contra el estado
**del momento**, y dentro de una transacción ese estado incluye lo que los renglones anteriores del
mismo lote acaban de escribir.

Ninguna consulta sobre el estado previo puede anticiparlo. Y publicar `synonymRowsToDelete: 0` cuando
se borran 106 **es peor que no tener el campo**: el número aparece en la firma de una operación
destructiva, con la autoridad de un dato medido, y no lo es. Por eso los tres campos se **revirtieron
por completo** —esquema, subconsulta, mapeo, acumuladores, Swagger, pruebas de Nivel A y el caso
B-C6 viejo— en vez de dejarse "por si acaso".

Lo que queda es lo único que sí conoce el número: `apply` con `dryRun: true`, que **simula el lote
completo en orden**. La feature hace que **eso** sea lo que se firma, y lo hace cumplir el **servidor**
en vez de confiarlo a un procedimiento escrito que alguien se salta.

---

## 3. Batería de tests

| Criterio de `acceptance` | Nombre exacto del `it()` | Archivo | Nivel |
|---|---|---|---|
| 1 — el informe declara su límite, y por qué | `el informe declara en Swagger que no puede anticipar cuantas filas de sinonimo se borraran y que solo el dryRun lo sabe` | `src/tariffs/tariffs.controller.spec.ts` | A |
| 2 — el `dryRun` sigue siendo la única fuente del número | `el ensayo reporta las colisiones que crea el propio lote al avanzar, que ninguna consulta sobre el estado previo puede ver` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 3 — el contrato exige la confirmación | `el contrato de apply exige la confirmacion del ensayo cuando dryRun es false y la prohibe cuando es true` | `src/tariffs/tariffs.controller.spec.ts` | A |
| 3 — el servidor rechaza el descuadre, sin `COMMIT` | `si lo confirmado no coincide con lo que la transaccion encuentra, el lote se rechaza y no se confirma` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 3 — el servidor no se apoya en el pipe | `apply con dryRun false y sin confirmacion no escribe: el servidor la exige aunque el contrato no la filtre` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 3 — contra PostgreSQL real | `B-C9: el servidor exige la confirmacion del ensayo contra la base real y rechaza la incorrecta sin COMMIT` | `test/app.e2e-spec.ts` | B |
| 4 — el informe sigue siendo de lectura pura | `el informe no escribe nada: no abre transaccion ni llama a save, update o delete` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |

**El criterio 4 apunta a la prueba que ya existía** (feature #2) y **no se tocó**: es un criterio de
preservación, y escribir una prueba nueva que afirme lo mismo no habría añadido ninguna garantía —
habría añadido una segunda copia que puede desincronizarse. Es la prueba que el enunciado de la
feature pide no romper.

El criterio 3 tiene **tres** entradas de Nivel A y una de Nivel B a propósito: son hechos distintos.
El contrato (zod) filtra en el borde; el servicio lo vuelve a exigir por si alguien entra por otro
camino; y que el rechazo ocurra **sin `COMMIT` contra el motor** sólo se puede afirmar contra
PostgreSQL de verdad.

---

## 4. Evidencia RED

`red_modo: nuevo`. **Cuatro de los cinco `it()` nuevos fallan en disco** y así se quedan hasta la fase
GREEN. El quinto —el criterio 2, que es de **preservación**— nace verde y su rojo se demuestra por
**mutación** en §4.3.

### 4.1 `pnpm test` — salida literal

```text
FAIL src/tariffs/tariff-synonym-cleanup.service.spec.ts
FAIL src/tariffs/tariffs.controller.spec.ts (6.37 s)

Summary of all failing tests
FAIL tariffs/tariff-synonym-cleanup.service.spec.ts
  ● TariffSynonymCleanupService - el dryRun es lo que se firma › si lo confirmado no coincide con lo que la transaccion encuentra, el lote se rechaza y no se confirma

    expect(received).rejects.toThrow()

    Received promise resolved instead of rejected
    Resolved to value: {"applied": 1, "batchId": "6a657c40-9190-421e-a0f6-7b288e9b4c47", "counts": {"after": {"levelFiveOnLevelFive": 157, "orphanTariffs": 3, "synonyms": 500, "tariffs": 11305}, "before": {"levelFiveOnLevelFive": 158, "orphanTariffs": 3, "synonyms": 500, "tariffs": 11306}}, "createdSynonyms": 1, "dryRun": false, "reassignedChildren": 0, "reassignedSynonyms": 0, "skippedDuplicateSynonyms": 1, "skippedDuplicateTerms": 0}

      at expect (../node_modules/.pnpm/expect@30.5.1/node_modules/expect/build/index.js:2116:15)
      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariff-synonym-cleanup.service.spec.ts:1146:11)

  ● TariffSynonymCleanupService - el dryRun es lo que se firma › apply con dryRun false y sin confirmacion no escribe: el servidor la exige aunque el contrato no la filtre

    expect(received).rejects.toThrow()

    Received promise resolved instead of rejected
    Resolved to value: {"applied": 1, "batchId": "695ffb2c-e230-451a-a06d-d64ef386b1a3", "counts": {"after": {"levelFiveOnLevelFive": 157, "orphanTariffs": 3, "synonyms": 501, "tariffs": 11305}, "before": {"levelFiveOnLevelFive": 158, "orphanTariffs": 3, "synonyms": 500, "tariffs": 11306}}, "createdSynonyms": 1, "dryRun": false, "reassignedChildren": 0, "reassignedSynonyms": 0, "skippedDuplicateSynonyms": 0, "skippedDuplicateTerms": 0}

      at expect (../node_modules/.pnpm/expect@30.5.1/node_modules/expect/build/index.js:2116:15)
      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariff-synonym-cleanup.service.spec.ts:1169:11)

FAIL tariffs/tariffs.controller.spec.ts (6.37 s)
  ● TariffsController - el contrato de la limpieza declara su limite › el informe declara en Swagger que no puede anticipar cuantas filas de sinonimo se borraran y que solo el dryRun lo sabe

    expect(received).toMatch(expected)

    Expected pattern: /no puede anticipar/i
    Received string:  "Lista las relaciones nivel 5 -> nivel 5 con su padre, su codigo y su descripcion, y NO modifica nada: no abre transaccion ni escribe. `suggestedTargetId` es una SUGERENCIA (el padre actual), no una decision: cual es el arancel real lo decide una persona. Cada renglon trae su cubo (A mecanico, B arrastra estructura, C parece arancel legitimo, D colision de termino) y los candidatos con DAI capturado salen marcados como fuera de alcance, con su motivo."

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:389:25)

  ● TariffsController - el contrato de la limpieza declara su limite › el contrato de apply exige la confirmacion del ensayo cuando dryRun es false y la prohibe cuando es true

    expect(received).toBe(expected) // Object.is equality

    Expected: false
    Received: true

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:412:34)


Test Suites: 2 failed, 21 passed, 23 total
Tests:       4 failed, 323 passed, 327 total
Snapshots:   0 total
Time:        8.284 s
Ran all test suites.
[ELIFECYCLE] Test failed. See above for more details.
```

**Los dos archivos de la batería aparecen fallando**, y fallan por la razón correcta:

- el informe **todavía no declara nada** (la descripción de Swagger es la de la feature #2, sin una
  sola palabra sobre el límite);
- el contrato **acepta** `dryRun: false` sin confirmación (`Expected: false / Received: true`);
- el servicio **aplica y devuelve el resultado** en vez de rechazar el lote — ahí está el valor
  completo pegado, con `skippedDuplicateSynonyms: 1` y una confirmación que decía 0.

Las 323 pruebas anteriores siguen verdes: la batería no rompió nada fuera de sí misma.

### 4.2 `pnpm run typecheck` — el mismo rojo, en el compilador

```text
$ tsc --noEmit -p tsconfig.json && tsc --noEmit -p test/tsconfig.json
src/tariffs/tariff-synonym-cleanup.service.spec.ts(1151,11): error TS2353: Object literal may only specify known properties, and 'confirmed' does not exist in type '{ items: { tariffId: string; targetTariffId: string; }[]; dryRun: boolean; }'.
[ELIFECYCLE] Command failed with exit code 2.
```

El contrato de zod es la fuente del tipo (`z.infer`), así que el rojo se ve **dos veces**: el campo de
confirmación no existe en el tipo, y el servicio no lo exige en tiempo de ejecución.

### 4.3 El criterio 2 es de PRESERVACIÓN: su rojo, por mutación

El criterio 2 dice que `apply` con `dryRun: true` **sigue** reportando esos conteos. Ese
comportamiento ya existe —es lo que el ensayo del 2026-09-18 midió— así que su prueba nace verde. Un
test verde no demuestra nada por sí solo, y por eso se rompió el código **a propósito**:

**Mutación aplicada** en `src/tariffs/tariff-synonym-cleanup.service.ts`, paso 6 de
`aplicarEnTransaccion`: la comprobación de choque pasó de mirar el **destino** a mirar el propio
candidato —`tariffId: item.targetTariffId` → `tariffId: item.tariffId`—, que es exactamente la clase
de error que dejaría de ver la colisión que el lote se crea a sí mismo.

```text
Summary of all failing tests
FAIL tariffs/tariff-synonym-cleanup.service.spec.ts
  ● TariffSynonymCleanupService - el dryRun es lo que se firma › el ensayo reporta las colisiones que crea el propio lote al avanzar, que ninguna consulta sobre el estado previo puede ver

    InternalServerErrorException: El conteo posterior no cuadra (sinonimos 501 en vez de 502): la transaccion no se confirma.

      at afirmarInvariantes (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariff-synonym-cleanup.service.ts:869:11)
      at TariffSynonymCleanupService.aplicarEnTransaccion (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariff-synonym-cleanup.service.ts:524:5)

Test Suites: 1 failed, 22 skipped, 1 of 23 total
Tests:       1 failed, 326 skipped, 327 total
```

**Código restaurado** (idéntico al anterior) y la prueba de vuelta en verde:

```text
Test Suites: 22 skipped, 1 passed, 1 of 23 total
Tests:       326 skipped, 1 passed, 327 total
Ran all test suites with tests matching "el ensayo reporta las colisiones que crea el propio lote".
```

La mutación tiró el test, así que el test **sí** prueba ese criterio.

### 4.4 Qué se revirtió en esta misma fase, y por qué no es "implementar"

La reversión del enfoque anterior toca código de producción, y eso normalmente **no** ocurre en RED.
Se hizo aquí a propósito y se declara: **no es código que ponga la batería en verde**, es el retiro de
un campo que la feature redefinida declara que **no puede existir**. Dejarlo mientras se escribe la
batería habría dejado el repositorio publicando un número falso durante toda la fase, y habría dejado
la batería midiéndose contra un contrato que ya se descartó.

---

## 5. Archivos modificados

### Fase RED

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/dto/tariff-cleanup.dto.ts` | modificado | **Reversión:** fuera `duplicateSynonymsOnParent` del renglón y `withDuplicateSynonyms` + `synonymRowsToDelete` del `summary`, con sus comentarios. |
| `src/tariffs/tariff-synonym-cleanup.service.ts` | modificado | **Reversión:** fuera `duplicate_synonyms_on_parent` de `FilaInforme`, la subconsulta agregada de `consultaCandidatos()`, la conversión de `aCandidato()` y los dos acumuladores de `resumir()`. |
| `src/tariffs/tariffs.controller.ts` | modificado | **Reversión:** la descripción de Swagger de `GET /tariffs/synonym-candidates` vuelve a la de la feature #2. |
| `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | modificado | **Reversión** del campo en la interfaz local y en el fixture, y de los 4 `it()` del enfoque anterior. Doble de `synonyms` hecho **fiel**: `find` filtra por arancel y `exists` consulta un conjunto **vivo** que `save` y `update` alimentan. `loteDeUno` viaja con su confirmación. Bloque nuevo con los 3 `it()` de Nivel A. |
| `src/tariffs/tariffs.controller.spec.ts` | modificado | Bloque nuevo con los 2 `it()` de Nivel A (declaración de Swagger y regla del contrato). |
| `test/app.e2e-spec.ts` | modificado | **B-C9 reescrito** al caso nuevo. B-C3, B-C4 y B-C5 pasan a mandar `confirmed`, porque el contrato de `apply` cambió. |
| `feature_list.json` | modificado | `#7` → `status: "red"`, `red_modo: "nuevo"`, `tdd_contract` nuevo (una entrada por criterio; el 3 con tres de Nivel A y una de Nivel B). |
| `progress/impl_el_informe_revela_los_sinonimos_que_se_borraran.md` | reescrito | Este documento. |
| `progress/current.md` | modificado | Feature activa, reversión, plan y batería. |

### Fase GREEN

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/dto/tariff-cleanup.dto.ts` | modificado | `confirmacionLimpiezaSchema` nuevo y `confirmed` en `aplicarLimpiezaSchema`, con un `superRefine` que lo **exige** con `dryRun: false` y lo **prohíbe** con `dryRun: true`. Comentario de `resumenCandidatosSchema` con el **límite declarado** del informe y su motivo medido. **Un solo esquema:** de ahí salen la validación, el tipo y Swagger. |
| `src/tariffs/tariff-synonym-cleanup.service.ts` | modificado | `afirmarConfirmacion()` nuevo, llamado como **paso 8b** de `aplicarEnTransaccion`, todavía dentro de la transacción. Nota en el JSDoc de `aplicar()`. |
| `src/tariffs/tariffs.controller.ts` | modificado | Descripción de Swagger de `GET /tariffs/synonym-candidates` con el límite y su motivo; la de `POST …/apply` con la regla de `confirmed`; `@ApiResponse` 409 nuevo. No se agregaron rutas ni se movió ninguna. |
| `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | modificado | Ajuste de T3c: el lote va **sin** `confirmed` a propósito. |
| `docs/verifications.md` | modificado | §4: medición nueva, y el renglón del enfoque descartado marcado como tal en el histórico. **Ningún piso se movió.** |
| `feature_list.json` | modificado | `#7` → `status: "in_review"`. |
| `progress/current.md` | modificado | Avance, decisiones y verificación. |

---

## 6. Decisiones de implementación

1. **La forma exacta del campo de confirmación.**
   `confirmed: { synonymRowsToDelete: number, tariffsToRemove: number }`, los dos enteros `>= 0`. Son
   los dos números que el ensayo devuelve para ese mismo lote —su `skippedDuplicateSynonyms` y su
   `applied`— y los únicos que describen lo que la operación **destruye**. Se llaman como lo que
   significan para quien firma, no como los campos internos del resultado.

2. **Obligatorio con `dryRun: false`; PROHIBIDO con `dryRun: true`.** Se eligió *prohibido* sobre
   *ignorado*, y se declara: pedir el ensayo **no confirma nada** —el ensayo *produce* el número, no lo
   verifica—, así que aceptar el campo ahí sugeriría lo contrario y el malentendido se pagaría en la
   llamada siguiente, que es la destructiva. El `superRefine` lo rechaza con **400** y el mensaje dice
   exactamente qué hacer.

3. **Dos puertas, no una.** El esquema de zod filtra en el borde (400) y `afirmarConfirmacion` lo
   vuelve a exigir dentro de la transacción (**409**). No es redundancia: un servicio que confía en que
   alguien más validó es un servicio que se aplica entero el día que lo llaman por otro camino. La
   segunda puerta tiene su propia prueba (T3c).

4. **La forma exacta del error.** `ConflictException` (409), lanzado **todavía dentro de la misma
   transacción**, así que no hay `COMMIT`. Es el mismo código que el servicio ya usa cuando el estado
   del catálogo cambió respecto de lo que quien llama creía (`restaurar` sobre un lote ya restaurado).
   El mensaje nombra cada medida con su etiqueta en español y **sólo con números**:

   > `El lote no se aplico porque lo confirmado ya no coincide con lo que la operacion encontro (filas de sinonimo por borrar: se confirmaron 0 y se encontraron 106): la transaccion no se confirma. Vuelve a correr el ensayo (dryRun) y firma el resultado nuevo.`

   Ninguna descripción del catálogo ni ningún id salen en él: este texto viaja al cliente **y** a la
   bitácora (acoplamiento 19).

5. **Dónde va la comprobación, y por qué ahí.** Paso **8b**: después del borrado y antes de la guarda
   del respaldo. No puede ir antes, porque `skippedDuplicateSynonyms` sólo es definitivo cuando el lote
   entero recorrió sus renglones —las colisiones las crea el propio lote al avanzar— y porque
   `tariffsToRemove` se compara contra las filas que el `DELETE` informó haber afectado
   (`borrado.affected`), no contra `items.length`: se confirma lo **medido**, no lo pedido.

6. **La declaración del límite va en los dos lugares que el criterio 1 pide**, y se verifican distinto:
   el comentario del esquema de zod se lee (un JSDoc no existe en *runtime*), y la descripción de
   Swagger la fija T1 sobre el metadato de `@ApiOperation`, que es lo que quien abre `/api/docs` ve de
   verdad. Las dos dicen lo mismo y con los números medidos: 68 destinos para 158 candidatos, 0
   aislado, 106 juntos.

7. **El doble de `synonyms` se hizo fiel, no conveniente.** Antes, `exists` consultaba una lista fija
   de descripciones y `find` devolvía la misma lista a cualquier arancel. Ahora `find` filtra por
   arancel y `exists` consulta un conjunto **vivo** que `save` y `update` alimentan, que es lo que hace
   PostgreSQL dentro de una transacción. Sin eso, **ninguna prueba de Nivel A podría reproducir la
   colisión que el lote se crea a sí mismo** — y esa colisión es el hecho que originó la feature. Un
   doble que no puede equivocarse no prueba nada.

---

## 7. El acoplamiento que esto toca: el ensayo y la aplicación real recorren el MISMO camino

Si el `dryRun` calculara distinto que la aplicación real, el número confirmado sería **teatro**.
Verificado en el código, y queda dicho:

- `aplicar()` llama a `aplicarEnTransaccion(manager, dto, usuarioId)` **igual en los dos modos**. La
  única diferencia está *después* de que el resultado ya está calculado: con `dryRun: true` se lanza
  `ReversionDeEnsayo` para que PostgreSQL haga `ROLLBACK`. Esa decisión fue de la feature #2 y por
  este motivo exacto: *"un `dryRun` implementado sin excepción —decidiendo paso a paso si escribir—
  sería un camino de código distinto del real, y entonces el ensayo no ensayaría nada"*.
- La **única** rama nueva que depende de `dryRun` dentro de la transacción es la primera línea de
  `afirmarConfirmacion` (`if (dto.dryRun) return;`), y **no toca ningún contador**: se ejecuta cuando
  `skippedDuplicateSynonyms` y `borrado.affected` ya están calculados, y no los modifica.
- Por lo tanto el número que el ensayo devuelve y el que la aplicación real mide salen de las **mismas
  líneas**: el mismo bucle sobre los renglones, el mismo `repoSyn.exists` sobre la descripción cruda
  del destino, el mismo `DELETE`.

Lo que el Nivel A no puede demostrar es que esas mismas líneas den el mismo resultado **contra el
motor** en dos transacciones distintas: eso es B-C9.

---

## 8. Refactor aplicado con la batería en verde

- **`afirmarConfirmacion` nació como función suelta**, fuera de la clase, junto a `afirmarInvariantes`
  y `afirmarInvariantesRestauracion`: son las tres guardas que se afirman dentro de la transacción, y
  leerlas juntas es leer lo que impide un `COMMIT` indebido.
- **El `if (!dto.dryRun)` se movió de la llamada al interior de la función.** En la llamada dejaba
  `aplicarEnTransaccion` con una rama más (SonarLint la marcó: complejidad cognitiva 16 sobre los 15
  permitidos); dentro de `afirmarConfirmacion` dice lo mismo y en el lugar donde está su motivo.
- **La lista de descuadres se armó con el patrón que ya existía** (`descuadresDe`): etiquetas en
  español, orden fijo, `filter` + `map`. No se extrajo a un helper compartido porque compara una forma
  distinta (`ConfirmacionLimpiezaDto`, dos campos) y forzar una firma común habría hecho ilegibles las
  dos.
- Tras cada ajuste la batería siguió en **327/327**: el refactor no cambió comportamiento.

---

## 9. Desviaciones del diseño

Ninguna respecto del enunciado de la feature. Dos **decisiones** que el enunciado dejaba abiertas y que
aquí quedan declaradas:

1. `confirmed` con `dryRun: true` se **prohíbe** (400), no se ignora. Motivo en §6.2.
2. La confirmación se exige **dos veces** —contrato y servicio— con códigos distintos (400 y 409),
   porque responden a preguntas distintas: *"el cuerpo está mal formado"* y *"el catálogo cambió"*.

**`arancode-web` no consume todavía ninguno de estos tres endpoints**, así que el cambio de contrato
—incompatible hacia atrás para `apply` con `dryRun: false`— **no rompe al front**. Lo que sí cambia son
las llamadas de la suite de Nivel B, y se actualizaron en la misma pasada (B-C3, B-C4 y B-C5 ahora
mandan su `confirmed`).

---

## 10. Verificación Nivel A

### 10.1 Fase RED — `pnpm run harness:verify` → `[OK]` (una sola corrida)

```text
[OK] Fase RED: 4 fallo(s) esperado(s) dentro de la bateria:
  src/tariffs/tariff-synonym-cleanup.service.spec.ts -> "... si lo confirmado no coincide con lo que la transaccion encuentra, el lote se rechaza y no se confirma"
  src/tariffs/tariff-synonym-cleanup.service.spec.ts -> "... apply con dryRun false y sin confirmacion no escribe: el servidor la exige aunque el contrato no la filtre"
  src/tariffs/tariffs.controller.spec.ts -> "... el informe declara en Swagger que no puede anticipar cuantas filas de sinonimo se borraran y que solo el dryRun lo sabe"
  src/tariffs/tariffs.controller.spec.ts -> "... el contrato de apply exige la confirmacion del ensayo cuando dryRun es false y la prohibe cuando es true"
[INFO] Fase RED (nuevo): typecheck, lint y jest toleran fallos SOLO en los archivos del tdd_contract:
       src/tariffs/tariffs.controller.spec.ts, src/tariffs/tariff-synonym-cleanup.service.spec.ts.
[INFO] Fase RED: 1 error(es) de tipos en src/tariffs/tariff-synonym-cleanup.service.spec.ts (tolerado).
[INFO] Fase RED: 3 hallazgo(s) de lint en archivos de la bateria (tolerados).
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

**Ningún fallo fuera de la batería.** Los 3 hallazgos de lint eran de formato (Prettier) y los resolvió
`pnpm run lint` en la fase GREEN.

### 10.2 Fase GREEN — `pnpm run harness:verify` → `[OK]`

```text
[OK] 7 feature(s) con estado valido (done=5, blocked=1, in_review=1).
[OK] Feature activa: #7 el_informe_revela_los_sinonimos_que_se_borraran [in_review].
[OK] Criterios con contrato: 23 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.
[OK] 5 feature(s) tdd:true revisada(s).
[OK] 51 archivo(s) .ts de produccion sin codigo de depuracion.
[OK] 24 archivo(s) de prueba sin .only ni tests deshabilitados.
[OK] Build correcto.
[OK] Typecheck sin errores fuera de la fase RED.
[OK] Lint limpio en 80 archivo(s) (0 errores, 0 advertencias).
Test Suites: 23 passed, 23 total
Tests:       327 passed, 327 total
[OK] Pruebas en verde: 327/327 tests, 0 suite(s) rota(s).
[OK] Cobertura sobre el minimo: lineas 89.21%, sentencias 88.62%, funciones 82.77%, ramas 71.31%.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

- **Pruebas:** 326 → **327**. Se **quitaron 4** (las del enfoque descartado) y se **agregaron 5**.
- **Advertencias de deuda:** **0**, igual al baseline vigente de `docs/verifications.md` §4 (leído del
  documento, no de memoria). La única advertencia es de **entorno** (parche de Node 24.20.0 frente al
  24.21.0 de `.nvmrc`) y no cuenta contra el baseline. **Ninguna advertencia nueva.**
- **Cobertura vs. piso** (`rules.cobertura_minima` = 85 / 84 / 78 / 67): **89.21 / 88.62 / 82.77 /
  71.31**. Holgura **4.21 / 4.62 / 4.77 / 4.31**: por debajo de los 5 puntos en las **cuatro**
  métricas, así que **el trinquete no sube y ningún piso baja**. Registrado en `docs/verifications.md`
  §4 y en su histórico.
- **Sin `any`, sin `eslint-disable` nuevos, sin `as` sueltos.** Los mocks siguen tipados y cada `it()`
  afirma sobre el **resultado**.

---

## 11. Prueba de Nivel B — **lo que se declaró**, y que el `leader` EJECUTÓ

> Esta sección la escribió el `implementer`, que **no ejecuta** el Nivel B: declara qué hay que
> comprobar y con qué comando. **Los resultados están en la §13**, donde el `leader` los anotó
> tras correrlos el 2026-09-18. Ninguno se dio por bueno sin ejecutarse.

### 11.1 Caso automatizado

- **Caso:** `B-C9: el servidor exige la confirmacion del ensayo contra la base real y rechaza la
  incorrecta sin COMMIT`, en `test/app.e2e-spec.ts`.
- **Comando:** `pnpm run test:e2e:docker` (PostgreSQL 17 **desechable** de `compose.yaml`).
  ⚠️ Nunca contra la base con los datos reales.
- **Qué comprueba:** siembra el par nivel 5 → nivel 5, fuerza el choque de un sinónimo propio, corre el
  ensayo, y luego (a) con una confirmación **incorrecta** espera **409** y que los conteos de `tariffs`
  y de `synonyms` **no se hayan movido**, y (b) con la confirmación que el ensayo devolvió espera
  **200** y un arancel menos. Deshace el lote para no dejar rastro.
- **Se actualizaron también B-C3, B-C4 y B-C5**, que aplicaban con `dryRun: false` y ahora mandan su
  `confirmed`. Sin eso responderían 400 y la suite de Nivel B fallaría entera: es parte de este cambio,
  no un efecto colateral.
- **Resultado:** **pendiente de ejecutar.**

### 11.2 El ensayo contra la copia del CATÁLOGO REAL — lo corre el `leader`

Lo que hay que comprobar, en ese orden y **en una copia desechable, nunca en producción**:

1. `GET /api/tariffs/synonym-candidates?take=500&skip=0` → el informe **no trae ningún campo** que
   prometa cuántas filas de sinónimo se borrarán, y su descripción en `/api/docs` declara el límite.
2. `POST /api/tariffs/synonym-candidates/apply` con los 158 renglones y **`dryRun: true`** → anotar
   `skippedDuplicateSynonyms` y `applied`. El valor esperado, por la medición del 2026-09-18, es
   **106** y **158** — pero es lo que hay que **verificar**, no lo que se da por hecho.
3. **Confirmación incorrecta:** el mismo lote con `dryRun: false` y
   `confirmed: { synonymRowsToDelete: 0, tariffsToRemove: 158 }` → debe responder **409**, y los
   conteos de `tariffs` y `synonyms` deben quedar **idénticos** a los de antes de la llamada (sin
   `COMMIT`). Éste es el caso que el enfoque anterior habría dejado pasar publicando un 0.
4. **Confirmación correcta:** el mismo lote con `confirmed` igual a lo que el paso 2 devolvió → debe
   **aplicar**, con `skippedDuplicateSynonyms` igual a lo confirmado.
5. `POST …/rollback` con el `batchId` → los conteos vuelven **exactamente** a `counts.before` y las
   **identidades** se conservan (es lo que B-C5 y el §13 de la feature #2 dejaron fijado).

El paso 3 es el que esta feature existe para hacer posible, y el único que no tenía forma de fallar
antes.

---

## 12. Acoplamientos revisados

| # | Acoplamiento | Cómo se respeta |
|---|---|---|
| 7 | `ResponseInterceptor` global | El controller devuelve el DTO desnudo; B-C9 lee `body.resource`. No se arma envoltorio. |
| 8 | `HttpExceptionFilter` global | El 409 sale por el filtro, con el `ConflictException` de Nest. No se construye el cuerpo a mano. |
| 9 | No hay `ValidationPipe` global | `POST …/apply` conserva su `@Body(new ZodValidationPipe(aplicarLimpiezaSchema))`, y la regla nueva vive **dentro** de ese mismo esquema: no hay validación manual dentro del método. |
| 12 | Los `bigint`/`numeric` llegan como **string** | Ya no se agrega ninguna columna cruda nueva: la subconsulta que lo obligaba se revirtió. `confirmed` son números del cuerpo JSON, no del driver. |
| 13 | TypeORM 1.x: `update`/`delete` con criterio vacío **lanzan** | Sin cambios: el `DELETE` sigue con `In(ids)` ya comprobado no vacío, y la guarda nueva se apoya en `borrado.affected`, que ese `DELETE` ya informaba. |
| 14 | `eslint --fix` borra aserciones necesarias | No se agregó ningún `as` suelto; los dobles siguen pasando por `comoDependencia<T>()`. |
| 17/18 | Guards y su orden | `POST …/apply` conserva `@Roles(UserRole.Admin)`; no se agregaron ni movieron rutas, y la prueba del orden frente a `@Get(':id')` sigue verde. |
| 19 | Winston escribe a archivo rotado | El mensaje del 409 lleva **sólo números y etiquetas**: ninguna descripción del catálogo ni id de persona. |
| — | §6.4 (ii) del diseño de la #2 — `uq_synonyms_tariff_desc` sobre la descripción **CRUDA** | Sigue siendo la definición de "chocar", y ahora se comprueba **una sola vez**, dentro de la transacción: la segunda copia (la subconsulta del informe) desapareció con la reversión. |

---

## 12.1 Un matiz sobre `tariffsToRemove`, señalado en la revisión

De los dos números confirmados, **el que de verdad protege es `synonymRowsToDelete`**.
`tariffsToRemove` es de facto **tautológico**: la guarda que ya existe en `aplicarEnTransaccion`
obliga a que las filas borradas sean exactamente `items.length`, así que confirmar ese número no
puede fallar por sí solo. Se conserva porque es lo que la persona lee primero en el ensayo —*"se
quitan 158 aranceles"*— y porque un día esa guarda podría relajarse; pero **no se le atribuye una
protección que hoy no da**. Quien lea este contrato debe saber cuál de los dos campos lo cuida.

---

## 13. Nivel B EJECUTADO por el leader (2026-09-18)

Contra una copia desechable del **catálogo real** (11,306 aranceles y 2,854 sinónimos, convertidos de
`raulzpxr_arancode.sql` — sólo `tariffs` y `synonyms`, ningún dato de personas). El contenedor se borró
al terminar. **Producción no se tocó.**

### El informe ya no promete lo que no puede saber

```
{"total":158,"byBucket":{"A":72,"B":86,"C":0,"D":0},"withOwnSynonyms":86,
 "withOwnChildren":0,"withCapturedDai":0,"withCollision":0,"outOfScope":0}
```

Sin `duplicateSynonymsOnParent`, sin `withDuplicateSynonyms` y sin `synonymRowsToDelete`.

### La secuencia completa

| Paso | Resultado |
|---|---|
| **1. `dryRun: true`** | `applied: 158`, **`skippedDuplicateSynonyms: 106`**. Es la única fuente del número |
| **2. Confirmación EQUIVOCADA** (`synonymRowsToDelete: 0`) | **HTTP 409**, sin `COMMIT`. Base intacta: `tariffs 11306`, `synonyms 2854`, **`synonym_cleanup_batches 0`** — ni siquiera quedó registro de lote |
| **3. Confirmación CORRECTA** (`106`) | **HTTP 200**, `applied: 158`, `after: {tariffs 11148, synonyms 2906, levelFiveOnLevelFive 0}` |
| **4. `rollback`** | `recreatedSynonyms: 106`, `reassignedSynonyms: 66`; conteos de vuelta a `{11306, 2854, 99, 158}` |

Mensaje literal del rechazo del paso 2:

> *El lote no se aplico porque lo confirmado ya no coincide con lo que la operacion encontro (filas de
> sinonimo por borrar: se confirmaron 0 y se encontraron 106): la transaccion no se confirma. Vuelve a
> correr el ensayo (dryRun) y firma el resultado nuevo.*

Sólo números: ninguna descripción, ningún id, ningún dato sensible.

### Lo que esto demuestra

**La confirmación que el servidor rechaza es exactamente la que habría producido el enfoque
descartado.** Si el campo estático se hubiera publicado, alguien habría firmado *"se borran 0 filas"* y
la operación se habría aplicado borrando 106. Ahora no puede: el servidor se niega.

### Suite automatizada

`node scripts/e2e-docker.mjs` → **21/21 en verde** con el contrato nuevo, incluidos B-C3, B-C4 y B-C5
actualizados para mandar su `confirmed`, y el B-C9 reescrito (confirmación incorrecta → 409 y conteos
intactos; correcta → 200).
