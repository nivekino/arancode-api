# Implementación — feature #2 `limpiar_aranceles_que_son_sinonimos`

## 1. Feature y fase

| | |
|---|---|
| **Feature** | `#2 limpiar_aranceles_que_son_sinonimos` — *"Separar los 158 aranceles que en realidad son textos de sinónimo"* |
| **Fases de esta pasada** | **RED** y **GREEN**, en una sola sesión |
| **`red_modo`** | `nuevo` — nada del código de producción de esta feature existía; la batería **falla en disco** |
| **Diseño que sigue** | `progress/design_limpiar_aranceles_que_son_sinonimos.md` (aprobado). Es la especificación de esta implementación |
| **Rol** | `implementer` |
| **Fecha** | 2026-09-17 |

### 1.1 Puerta humana

> **La puerta humana está EXPLÍCITAMENTE AUTORIZADA para esta sesión: Kevin eligió "avanzar de
> corrido" tras preguntársele de forma directa el 2026-09-17.**

Es decir: la batería de tests de la §5 del diseño se aprobó por adelantado —tal cual está escrita, sin
cambios— y el ciclo **no se detiene** entre RED y GREEN. Queda escrito aquí para que el `reviewer`
pueda auditar que la puerta se respetó y no se saltó.

### 1.2 Decisiones tomadas sobre las preguntas abiertas del §9 del diseño

| # | Pregunta | Decisión |
|---|---|---|
| P1 | Nombres de las rutas | **Confirmadas** tal como las propone el diseño: `GET /api/tariffs/synonym-candidates`, `POST …/apply`, `POST …/rollback` |
| P2 | ¿Restauración como endpoint? | **Sí, endpoint**, para que tenga pruebas de Nivel A |
| P4 | `is_active` del sinónimo nuevo | **Hereda** del candidato |
| P5 | `created_by` del sinónimo nuevo | **El administrador que aplica**; el valor original queda en el `snapshot` |
| P6 | Cubo C con DAI capturado | **Se excluyen del alcance**; el informe los reporta aparte con su motivo |
| P7 | Conteos de las tablas de respaldo en `cargar.mjs` | **Sí**, añadidos al bloque de verificación |
| P8 | Retención de los lotes de respaldo | **Indefinida** |

**Siguen ABIERTAS y son de negocio. Bloquean el Nivel B, NO esta implementación:**

- ⚠️ **P3 — ¿Quién firma el informe?** La lista aprobada es la *entrada* de la operación: hace falta
  una persona con autoridad de negocio sobre el catálogo, no sólo un administrador técnico. Sin ese
  nombre no se puede ejecutar el caso **B-C8**.
- ⚠️ **P9 — ¿Existe una copia de `sql/salida/003-datos.sql` accesible para quien ejecute el Nivel B?**
  Sin datos no hay **B-C1**, y sin B-C1 no hay informe que firmar.

## 2. Batería de tests

Es la de la §5 del diseño, **sin modificaciones**: 23 pruebas de Nivel A y 3 de Nivel B.

### Criterio 1 — el informe

| # | `it()` | Archivo | Nivel |
|---|---|---|---|
| 1 | `el informe lista cada candidato con su padre, su codigo y su descripcion` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 2 | `el informe no escribe nada: no abre transaccion ni llama a save, update o delete` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 3 | `el informe clasifica en el cubo C al candidato que trae DAI capturado` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 4 | `el informe marca la colision cuando el destino ya tiene ese mismo termino` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 5 | `el informe sugiere el padre como arancel real sin decidir por el usuario` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 6 | `el informe exige rol de administrador` | `src/tariffs/tariffs.controller.spec.ts` | A |
| 7 | `las rutas de limpieza se declaran antes de la ruta por id` | `src/tariffs/tariffs.controller.spec.ts` | A |
| 8 | `B-C1: el informe contra la base real lista los 158 candidatos y reporta su clasificacion` | `test/app.e2e-spec.ts` | **B** |

### Criterio 2 — transaccional y reversible

| # | `it()` | Archivo | Nivel |
|---|---|---|---|
| 9 | `la limpieza corre dentro de una sola transaccion` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 10 | `si un renglon del lote ya no es candidato, no se aplica ninguno` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 11 | `cada fila aplicada queda respaldada con su arancel, sus sinonimos y sus hijos antes de borrarse` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 12 | `con dryRun la transaccion revierte y devuelve los conteos que habria dejado` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 13 | `restaurar un lote reinserta el arancel con su id original y devuelve sus hijos a su padre anterior` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 14 | `restaurar un lote ya restaurado no vuelve a tocar la base` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 15 | `un lote vacio se rechaza con 400 antes de llegar al criterio de TypeORM` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 16 | `B-C3: aplicar y restaurar contra PostgreSQL real deja los conteos exactamente como estaban` | `test/app.e2e-spec.ts` | **B** |
| 27 | `restaurar un lote con un sinonimo borrado por colision lo recrea y los conteos vuelven a counts.before` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 28 | `si la restauracion no devuelve los conteos al estado anterior, la transaccion no se confirma` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |

Las pruebas **27** y **28** no estaban en la §5 del diseño: se añadieron el 2026-09-17 al corregir el
hallazgo **H1** de la revisión (§12). Cierran el camino de vuelta atrás del criterio 2, que era el
único que la batería original no cubría.

### Criterio 3 — ningún sinónimo se pierde, ningún arancel legítimo se borra

| # | `it()` | Archivo | Nivel |
|---|---|---|---|
| 17 | `los sinonimos propios del candidato se reasignan al arancel real antes de borrarlo` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 18 | `la descripcion del candidato queda como sinonimo del arancel real` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 19 | `un termino que ya existe en el destino se reporta como omitido por duplicado y no se pierde` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 20 | `los hijos propios del candidato se recuelgan del arancel real y ninguno queda huerfano` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 21 | `solo se borran los ids aprobados, con criterio explicito y no vacio` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 22 | `un arancel que no es relacion nivel 5 a nivel 5 se rechaza sin borrar nada` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 23 | `si el conteo posterior no cuadra, la transaccion no se confirma` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 24 | `B-C4: tras aplicar contra la base real, ningun sinonimo previo del destino desaparecio` | `test/app.e2e-spec.ts` | **B** |
| 25 | `el borrado del arancel ocurre despues de reasignar sus sinonimos, nunca antes` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 26 | `un sinonimo propio que choca con uno del destino se omite, se reporta y no aborta el lote` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |
| 29 | `un destino que es a su vez candidato del mismo lote se rechaza con 400` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | A |

La prueba **29** tampoco estaba en la §5: se añadió al corregir el hallazgo **H3** (§12).

Además de las 23 de la §5, la fase RED añadió **13 pruebas de apoyo**: el resumen del informe, el
filtro por cubo con paginación, la guarda de `level = 5` en la consulta, el `created_by` que no sale
por la API, los candidatos fuera de alcance por DAI (informe y rechazo al aplicar), la bitácora sin
descripciones, el lote sin respaldo escrito, los dos endpoints de escritura nuevos en la tabla de
`@Roles(Admin)` y las tres de delegación. No sustituyen a ninguna de la §5: la refuerzan. **Total:
36 pruebas nuevas** (247 → 283).

**Tras la revisión del 2026-09-17** se sumaron **3 pruebas más** (27, 28 y 29), las tres en
`src/tariffs/tariff-synonym-cleanup.service.spec.ts`: **283 → 286**. Las tres están registradas en el
`tdd_contract` de `feature_list.json` y su texto existe literal en el archivo declarado (CHECK 3c).

## 3. Evidencia RED

`red_modo: nuevo`. La batería **falló en disco**: los archivos
`src/tariffs/tariff-synonym-cleanup.service.ts`, `src/tariffs/dto/tariff-cleanup.dto.ts` y las dos
entidades de respaldo **no existían**, así que la suite no compila ni carga. **No se tocó una sola
línea de código de producción antes de capturar esto.**

### 3.1 `pnpm test` (salida literal, 2026-09-17)

```
FAIL src/tariffs/tariff-synonym-cleanup.service.spec.ts
  ● Test suite failed to run

    Cannot find module './entities/synonym-cleanup-batch.entity' from 'tariffs/tariff-synonym-cleanup.service.spec.ts'

      at Resolver._throwModNotFoundError (../node_modules/.pnpm/jest-resolve@30.5.1/node_modules/jest-resolve/build/index.js:1031:11)
      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariff-synonym-cleanup.service.spec.ts:6:1)

FAIL src/tariffs/tariffs.controller.spec.ts (7.27 s)
  ● TariffsController - autorizacion declarada › el endpoint de escritura aplicarLimpieza exige rol de administrador

    expect(received).toEqual(expected) // deep equality

    Expected: ["admin"]
    Received: undefined

      at tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:104:31

  ● TariffsController - autorizacion declarada › el endpoint de escritura restaurarLimpieza exige rol de administrador

    expect(received).toEqual(expected) // deep equality

    Expected: ["admin"]
    Received: undefined

      at tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:104:31

  ● TariffsController - autorizacion declarada › el informe exige rol de administrador

    expect(received).toEqual(expected) // deep equality

    Expected: ["admin"]
    Received: undefined

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:208:42)

  ● TariffsController - autorizacion declarada › las rutas de limpieza se declaran antes de la ruta por id

    expect(received).toContain(expected) // indexOf

    Expected value: "synonym-candidates"
    Received array: ["/", "search", "export", ":id", ":id/path", "/", ":id", ":id", "import", "import/synonyms", …]

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:226:19)

  ● TariffsController - delegacion › el informe de candidatos delega la consulta ya validada al servicio de limpieza

    TypeError: controlador.informeCandidatos is not a function

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:326:22)

  ● TariffsController - delegacion › aplicar la limpieza pasa el id del administrador que la autoriza

    TypeError: controlador.aplicarLimpieza is not a function

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:333:22)

  ● TariffsController - delegacion › restaurar la limpieza pasa el id del lote y no el cuerpo completo

    TypeError: controlador.restaurarLimpieza is not a function

      at Object.<anonymous> (tariffs/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/tariffs/tariffs.controller.spec.ts:339:22)

Test Suites: 2 failed, 18 passed, 20 total
Tests:       7 failed, 247 passed, 254 total
Snapshots:   0 total
Ran all test suites.
```

Los **dos** archivos de la batería de Nivel A aparecen fallando:
`tariff-synonym-cleanup.service.spec.ts` (la suite entera no carga) y `tariffs.controller.spec.ts`
(7 pruebas en rojo).

### 3.2 `npx tsc --noEmit -p tsconfig.json` (salida literal)

El rojo del compilador es la otra mitad de la evidencia: *"si el test no compila porque el método no
existe, ese fallo de compilación **es** el rojo"*.

```
src/tariffs/tariff-synonym-cleanup.service.spec.ts(6,37): error TS2307: Cannot find module './entities/synonym-cleanup-batch.entity' or its corresponding type declarations.
src/tariffs/tariff-synonym-cleanup.service.spec.ts(7,36): error TS2307: Cannot find module './entities/synonym-cleanup-item.entity' or its corresponding type declarations.
src/tariffs/tariff-synonym-cleanup.service.spec.ts(10,45): error TS2307: Cannot find module './tariff-synonym-cleanup.service' or its corresponding type declarations.
src/tariffs/tariffs.controller.spec.ts(10,50): error TS2307: Cannot find module './tariff-synonym-cleanup.service' or its corresponding type declarations.
src/tariffs/tariffs.controller.spec.ts(208,20): error TS2345: Argument of type '"informeCandidatos"' is not assignable to parameter of type 'keyof TariffsController'.
src/tariffs/tariffs.controller.spec.ts(266,7): error TS2554: Expected 3 arguments, but got 4.
src/tariffs/tariffs.controller.spec.ts(326,22): error TS2339: Property 'informeCandidatos' does not exist on type 'TariffsController'.
src/tariffs/tariffs.controller.spec.ts(333,22): error TS2339: Property 'aplicarLimpieza' does not exist on type 'TariffsController'.
src/tariffs/tariffs.controller.spec.ts(339,22): error TS2339: Property 'restaurarLimpieza' does not exist on type 'TariffsController'.
```

### 3.3 Comprobación adicional por mutación (calidad de la batería, ya en verde)

El `red_modo` es `nuevo` y la evidencia de arriba es la que el CHECK 3d exige. Aparte de eso, y con la
batería ya en verde, se comprobó que las dos pruebas que fijan el **orden de los pasos** no pasan por
casualidad: se quitó a propósito el `UPDATE` que reasigna los sinónimos propios
(`repoSyn.update({ id }, { tariffId: destino })` en `tariff-synonym-cleanup.service.ts`) y cayeron
exactamente las dos que debían caer.

```
● TariffSynonymCleanupService.aplicar › los sinonimos propios del candidato se reasignan al arancel real antes de borrarlo
● TariffSynonymCleanupService.aplicar › el borrado del arancel ocurre despues de reasignar sus sinonimos, nunca antes
Tests:       2 failed, 27 passed, 29 total
```

El código se **restauró** y la suite volvió a 283/283. Es el modo de falla más caro de esta feature
—el `ON DELETE CASCADE` llevándose los términos en silencio— y ahora consta que la prueba lo detecta.

### 3.4 El gate en fase `red`

`pnpm run harness:verify` con la feature en `red` (modo `nuevo`) terminó en **`[OK]`**, tolerando los
fallos **sólo** dentro de los dos archivos del `tdd_contract` y exigiendo que al menos uno fallara.
La salida está en la §8.

## 4. Archivos modificados

### Fase RED (sólo pruebas y estado del harness)

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **nuevo** | 21 de las 23 pruebas de Nivel A, con dobles tipados y sin `any` |
| `src/tariffs/tariffs.controller.spec.ts` | modificado | Pruebas 6 y 7, los dos endpoints de escritura nuevos en la tabla de `@Roles(Admin)` y tres pruebas de delegación |
| `test/app.e2e-spec.ts` | modificado | Las 3 pruebas de **Nivel B** (B-C1, B-C3, B-C4) y su limpieza acotada al prefijo |
| `feature_list.json` | modificado | Feature #2 a `red`, `red_modo: nuevo` y `tdd_contract` completo |
| `progress/impl_limpiar_aranceles_que_son_sinonimos.md` | **nuevo** | Este documento |
| `progress/current.md` | modificado | Estado de la sesión, escrito durante el trabajo |

### Fase GREEN (código de producción)

| Archivo | Acción | Descripción |
|---|---|---|
| `src/tariffs/dto/tariff-cleanup.dto.ts` | **nuevo** | Los contratos de zod de los tres endpoints: un solo esquema por contrato |
| `src/tariffs/entities/synonym-cleanup-batch.entity.ts` | **nuevo** | Lote de respaldo |
| `src/tariffs/entities/synonym-cleanup-item.entity.ts` | **nuevo** | Renglón de respaldo con el `snapshot` |
| `src/tariffs/tariff-synonym-cleanup.service.ts` | **nuevo** | `informe()`, `aplicar()` y `restaurar()` |
| `src/tariffs/tariffs.controller.ts` | modificado | Tres endpoints, declarados **antes** de `@Get(':id')` |
| `src/tariffs/tariffs.module.ts` | modificado | Las dos entidades nuevas en `forFeature` y el proveedor nuevo |
| `sql/001-esquema.sql` | modificado | DDL de `synonym_cleanup_batches` y `synonym_cleanup_items`, con `CREATE TABLE IF NOT EXISTS` |
| `scripts/db/cargar.mjs` | modificado | Conteos de las dos tablas de respaldo en el bloque de verificación (P7), incluido el de lotes **sin restaurar** |
| `src/tariffs/tariff-export.spec.ts` | modificado | El controlador gana una dependencia: su doble en `crearControlador()` |
| `feature_list.json` y `docs/verifications.md` §4 | modificados | El piso de cobertura sube (trinquete): 83/82/73/65 → **84/84/76/67** |

## 5. Decisiones de implementación

1. **El informe es una lectura pura y se demuestra.** `informe()` no recibe el `DataSource` para
   escribir: toma el repositorio de `Tariff`, arma **una** consulta con `JOIN` sobre
   `idx_tariffs_parent` filtrada por `h.level = 5 AND p.level = 5`, y clasifica en memoria. La prueba
   2 afirma que `transaction`, `save`, `update` y `delete` **no se invocaron**.
2. **La clasificación en cubos y la paginación ocurren sobre el conjunto ya clasificado.** El cubo es
   un cálculo de la aplicación (no una columna), así que filtrar por cubo en SQL y paginar en SQL
   darían conteos incoherentes entre `summary` y `items`. El conjunto está cerrado en 158 filas
   (§1.1 del diseño), así que traerlo completo y repartirlo en memoria es correcto y barato. El
   `summary` se mide **siempre sobre el total**, nunca sobre la página.
3. **La decisión de negocio es una entrada.** `aplicar()` **no recalcula** cuál es el arancel real:
   recibe la lista aprobada y, dentro de la transacción y **con bloqueo**, revalida que cada renglón
   siga siendo un candidato legítimo (existe, `level = 5`, su padre es `level = 5`, el destino existe,
   es `level = 5` y no es el propio candidato). Cualquier renglón que falle tira el lote **entero**.
4. **El orden de los nueve pasos es el contrato de la operación**, no un detalle: respaldo →
   reasignar hijos → reasignar sinónimos propios → insertar el término del candidato → borrar →
   conteos y aserción de invariantes. Las pruebas 11, 17 y 25 lo fijan afirmando sobre
   `invocationCallOrder`, que es lo único que puede demostrar en Nivel A que el `ON DELETE CASCADE`
   no se llevó nada.
5. **La colisión se comprueba antes, no se atrapa después.** En PostgreSQL un `23505` **aborta la
   transacción completa**, así que un `try/catch` alrededor del `INSERT` dejaría el resto del lote
   reventando. Se espeja `TariffImportService.importarSinonimos`: `exists({ tariffId, description })`
   con la descripción **cruda** (`uq_synonyms_tariff_desc` está declarada sobre `description`, no
   sobre `arancode_normalizar(...)`; deduplicar normalizando borraría términos que la base considera
   distintos — *"PIÑA" y "PINA"*).
6. **`dryRun` revierte a propósito.** Se ejecutan los nueve pasos y se lanza una excepción interna de
   reversión (`ReversionDeEnsayo`, privada del módulo) que se atrapa **fuera** de la transacción: la
   respuesta trae los conteos que *habría* dejado y la base queda intacta. Es el modo con el que se
   corre la primera vez contra la base real, siempre.
7. **La restauración no destruye ediciones posteriores.** El sinónimo creado se borra **sólo** si
   sigue existiendo y su `description` sigue siendo la del `snapshot`; si alguien lo editó después, se
   reporta en `editedSynonyms` y no se toca. Los sinónimos omitidos por duplicado **no se recrean**:
   nunca dejaron de existir en el destino, y el reporte lo dice.

## 6. Refactor aplicado con la batería en verde

- Los conteos de antes y después salen de **un solo** método privado `contar(manager)`, que devuelve
  las cuatro medidas del §4.7 en un orden fijo. Antes estaban escritos dos veces y el invariante
  comparaba peras con manzanas en cuanto alguien añadiera una medida.
- La revalidación con bloqueo, el respaldo y la aplicación por renglón quedaron en métodos privados
  nombrados por lo que hacen (`bloquearYRevalidar`, `respaldar`, `moverCandidato`), con
  `aplicarEnTransaccion` como la secuencia legible de los nueve pasos.
- La clasificación en cubos vive en una función pura (`clasificar`), que es lo que hace comprobables
  las pruebas 3, 4 y el resumen sin tocar la base.

La batería siguió en verde después de cada paso: el refactor no cambió comportamiento.

## 7. Desviaciones del diseño

| Desviación | Motivo |
|---|---|
| Las llaves del **resumen** y del **resultado** van en inglés (`summary.byBucket`, `withOwnSynonyms`, `skippedDuplicateTerms`, `counts.before/after`) y no en el español del boceto del §2.2 y del §4.3 del diseño | `CLAUDE.md` y `CHECKPOINTS.MD` fijan que el **contrato público** (rutas y llaves de DTO) va en inglés. La tabla de campos por renglón del §2.2 ya estaba en inglés; el boceto del resumen no. Se unifica en inglés y **queda declarado aquí**: no es una desviación silenciosa |
| La contabilidad de filas de `synonyms` es `después = antes + creados − sinónimosBorradosPorDuplicado`, en vez de la fórmula del §4.7 (`+ items.length + Σ sinónimosPropios − omitidos`) | La fórmula del diseño supone que los sinónimos propios se **borran y se reinsertan**; la implementación los **reasigna con un `UPDATE`**, así que esas filas no cambian el conteo. La intención del invariante (ninguna fila desaparece sin quedar reportada) se conserva exactamente, y la prueba 23 la fija |
| El informe pagina y filtra por cubo **en memoria** | El cubo es un cálculo de la aplicación. Ver la decisión 2 |
| **La restauración RECREA el sinónimo propio que la limpieza borró por colisión**, en vez de sólo reasignarlo. `snapshot.synonyms` guarda además `createdBy`, y `ResultadoRestauracionDto` gana `recreatedSynonyms` y `reassignedSynonyms` | **Desviación declarada el 2026-09-17, al corregir el hallazgo H1 de la revisión.** El paso 4 del apartado *"Cómo se restaura"* del diseño dice "se devuelven los sinónimos propios a `tariff_id = <candidato>`" dando por hecho que todos siguen existiendo; con el modelo de "reasignar" (y no "borrar y reinsertar"), el que choca con `uq_synonyms_tariff_desc` **se borra**, así que la vuelta atrás tiene que **reinsertarlo**. Un `update` sobre esa fila afecta 0 filas y el término se perdía en silencio. Ver §12 |
| **`restaurar()` afirma invariantes contra `lote.counts.before`** antes del `COMMIT`, con `afirmarInvariantesRestauracion` | **Declarada el 2026-09-17 (H1).** Es el paso 6 del apartado *"Cómo se restaura"* —*"los conteos deben volver a ser **exactamente** los de `counts.antes`"*— convertido en guarda ejecutable, espejo de la del paso 9 de `aplicar()`. La única diferencia admitida es `editedSynonyms`, y va con su conteo propio |
| **La revalidación rechaza el renglón cuyo destino es candidato de otro renglón del mismo lote** | **Declarada el 2026-09-17 (H3).** El diseño (§4.3, paso 2) sólo pedía rechazar `targetTariffId === tariffId`. El caso de la cadena nivel 5 → nivel 5 → nivel 5 salía como **500** por descuadre de invariantes; ahora sale como el **400** de negocio que produce el resto de la revalidación |

Ninguna desviación toca las **rutas**, los nombres de **columna** ni el DDL: ahí se siguió el diseño
al pie de la letra.

## 8. Verificación de Nivel A

### Fase RED

```
[OK] Fase RED: 8 fallo(s) esperado(s) dentro de la bateria
[INFO] Fase RED: cobertura no evaluada; se exige al pasar a green.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 2 advertencia(s). Recuerda el Nivel B.
```

### Fase GREEN

```
==> CHECK 5 - Compilacion (pnpm run build)
[OK] Build correcto.
==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.
==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 72 archivo(s) (0 errores, 0 advertencias).
==> CHECK 6 - Pruebas unitarias (jest --coverage)
Test Suites: 20 passed, 20 total
Tests:       283 passed, 283 total
[OK] Pruebas en verde: 283/283 tests, 0 suite(s) rota(s).
==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 88.46%, sentencias 87.85%, funciones 79.9%, ramas 70.56%.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

**Iteraciones con `[FAIL]`:** una. El CHECK 5c marcó 43 hallazgos de lint en los archivos nuevos
(formato de Prettier, un `String()` y tres `Number()` innecesarios sobre valores que ya eran del tipo
correcto, un genérico usado una sola vez y tres `expect.objectContaining` anidados que devuelven
`any`). Se corrigieron **a mano y con `pnpm run lint`**, ninguno con `eslint-disable`. La segunda
corrida quedó en `[OK]`.

- **Advertencias de deuda vs. baseline:** **0 == 0**, leído de `docs/verifications.md` §4. Ninguna
  advertencia nueva. La única advertencia de la corrida es **de entorno** (Node 24.20.0 frente al
  24.21.0 de `.nvmrc`) y no cuenta como deuda: ya estaba en la corrida de arranque de esta sesión.
- **Cobertura vs. piso:** medida **88.46 / 87.85 / 79.9 / 70.56** contra el piso vigente de entonces
  (83 / 82 / 73 / 65). El gate informó **holgura ≥ 5 puntos en las cuatro métricas**, así que el
  trinquete **subió en esta misma pasada** a **84 / 84 / 76 / 67**, en `feature_list.json` y en
  `docs/verifications.md` §4. El gate volvió a correr después de subirlo y siguió en `[OK]`.

## 9. Prueba de Nivel B — **PARCIALMENTE EJECUTADA** (actualizado 2026-09-18)

> ### ⚠️ Corrección al 2026-09-18: lo que esta sección decía era incorrecto
>
> Se declaró que el Nivel B **no se podía ejecutar en absoluto** porque no hay `.env`, ni
> `sql/salida/003-datos.sql`, ni base. Eso era cierto **solo para los casos que necesitan el catálogo
> real**. Los casos que corren contra el **PostgreSQL desechable de `compose.yaml`** —que nace vacío y
> cuyos datos siembra la propia suite— **sí eran ejecutables aquí**: `scripts/e2e-docker.mjs` levanta
> la base y solo necesita Docker.
>
> **B-C1, B-C3 y B-C4 se ejecutaron el 2026-09-18** (`node scripts/e2e-docker.mjs`, con `DB_PORT`
> libre porque el 5432 estaba ocupado). **B-C3 FALLÓ**, y encontró un defecto grave que el Nivel A no
> podía ver — ver §13. Tras corregirlo: **20/20 en verde**, con **B-C5** nuevo.
>
> La lección, escrita para que no se repita: *"no hay base"* no es lo mismo que *"no hay catálogo
> real"*. Confundirlas dejó sin correr durante un día unas pruebas que sí se podían correr, y el
> defecto llegó a `develop`.

**Asignado a: Kevin (`kevinmm@kata-software.com`).** Es el responsable de ejecutar **B-C1 … B-C8**
contra la base real, en el orden de la tabla de abajo y con las tres precondiciones cumplidas. La
asignación cubre la puerta de `CHECKPOINTS.MD:40` (*"el caso se ejecutó **o quedó asignado a una
persona**"*): los ocho casos siguen **sin ejecutar** —no hay `.env`, no existe
`sql/salida/003-datos.sql` y no hay base de arancode en esta máquina— y su resultado se registra en
esta misma sección conforme se cierren.

| | |
|---|---|
| **Responsable** | Kevin — `kevinmm@kata-software.com` |
| **Qué ejecuta** | Los ocho casos **B-C1 … B-C8** de la tabla de abajo |
| **Comandos** | `GET /api/tariffs/synonym-candidates` (B-C1, B-C2, sólo lectura) · `POST …/apply` con `dryRun: true` y luego `false` (B-C3, B-C8) · `POST …/rollback` (B-C4) · `pnpm run test:e2e:docker` (B-C3, B-C4, B-C5) · `pnpm run db:cargar -- --solo-esquema` (B-C6) |
| **Contra qué base** | B-C3, B-C4 y B-C5 contra el **PostgreSQL 17 desechable** de `compose.yaml`, que nace vacío. B-C1, B-C2, B-C6, B-C7 y B-C8 contra la **base real**, con el `pg_dump` verificado de la precondición 1 |
| **Resultado** | **B-C1, B-C3, B-C4 y B-C5: EJECUTADOS y en verde** el 2026-09-18 contra el PostgreSQL desechable. **B-C2, B-C6, B-C7 y B-C8: pendientes**, y lo siguen estando porque exigen el catálogo real |

La pregunta **P3** del diseño (*quién firma el informe*) queda cerrada con esta asignación. **P9**
(si hay una copia accesible de los datos) sigue abierta y es lo que bloquea B-C1 y B-C8.

### Precondiciones, las tres, sin excepción

1. Respaldo `pg_dump -t tariffs -t synonyms -t synonym_cleanup_batches -t synonym_cleanup_items -Fc`
   tomado **y verificado**: restaurado en una base de descarte y con los `count(*)` cuadrados contra
   el origen. Un volcado que nadie restauró no es un respaldo, es un archivo. El `.dump` **no se
   versiona**.
2. `pnpm run db:cargar -- --solo-esquema` aplicado, con `synonym_cleanup_batches` y
   `synonym_cleanup_items` creadas. `synchronize` sigue **apagado**.
3. Ventana sin usuarios capturando.

### Casos

| Caso | Qué prueba | Comando / dónde | Resultado |
|---|---|---|---|
| **B-C1** | El informe contra la base real: lista **los 158** y reporta `\|A\|`, `\|B\|`, `\|C\|`, `\|D\|`. Es la medición que responde al §3.3 y la que da la tasa de acierto de la regla | `GET /api/tariffs/synonym-candidates` contra la base real, **sólo lectura** | **Pendiente** (bloqueado por P9) |
| **B-C2** | Cuántos de los 158 tienen sinónimos propios y cuántos tienen hijos propios | Mismo informe, campos `ownSynonymCount` / `ownChildrenCount` | **Pendiente** |
| **B-C3** | `dryRun: true` sobre el lote completo: conteos esperados, transacción revertida, **base intacta** | `POST /api/tariffs/synonym-candidates/apply` con `dryRun: true`; y `pnpm run test:e2e:docker` para la prueba automatizada equivalente | **Pendiente** |
| **B-C4** | Aplicar un lote pequeño (3-5 renglones del cubo A) y **restaurarlo**: los conteos vuelven exactamente a `counts.before` | `…/apply` y `…/rollback`; automatizado en `test/app.e2e-spec.ts` | **Pendiente** |
| **B-C5** | `ON DELETE CASCADE` de `synonyms` y `SET NULL` de `tariffs` observados de verdad | `pnpm run test:e2e:docker` (base **desechable**) | **Pendiente** |
| **B-C6** | El DDL nuevo aplicado sobre una base existente sin romper la reejecutabilidad de `sql/001-esquema.sql` | `pnpm run db:cargar -- --solo-esquema`, dos veces | **Pendiente** |
| **B-C7** | La búsqueda sigue encontrando los términos migrados por `scope=synonyms`, con los índices GIN **sin reconstruir** | Base desechable y base real tras aplicar | **Pendiente** |
| **B-C8** | Aplicar el lote definitivo, con sus conteos antes/después firmados por quien revisó el informe | Base real | **Pendiente** (bloqueado por P3 y por B-C1) |

Las 3 pruebas automatizadas de Nivel B (`B-C1`, `B-C3`, `B-C4`) ya están **escritas** en
`test/app.e2e-spec.ts` y corren con `pnpm run test:e2e:docker` contra el PostgreSQL 17 desechable de
`compose.yaml`, que nace vacío y siembra su propio par nivel 5 → nivel 5. **Nunca se apuntan a la
base con los datos reales.** Lo que esas tres pruebas **no** pueden medir —los 158, el tamaño de cada
cubo y la tasa de acierto— es exactamente lo que queda como ejecución manual de B-C1 y B-C2.

## 10. Acoplamientos revisados

| # | Acoplamiento | Cómo se respetó |
|---|---|---|
| 5 | `synchronize: false` | El DDL de las dos tablas se escribió en `sql/001-esquema.sql` con `CREATE TABLE IF NOT EXISTS` (el archivo sigue siendo reejecutable) y se aplica con `pnpm run db:cargar -- --solo-esquema`. `synchronize` **no se tocó** |
| 6 | La normalización vive en dos lados | **No se tocó** `arancode_normalizar()` ni `normalizarTermino()`, así que **no hay que reconstruir los índices GIN**. La deduplicación de sinónimos compara la descripción **cruda**, que es sobre lo que está declarada `uq_synonyms_tariff_desc` |
| 7 | `ResponseInterceptor` global | Los tres endpoints devuelven su **DTO desnudo**. El controlador no arma envoltorio |
| 8 | `HttpExceptionFilter` global | Los errores salen por el filtro. La colisión `23505` se evita **antes**, no se atrapa: dentro de una transacción el 409 llegaría con el lote ya revertido |
| 9 | No hay `ValidationPipe` global | Cada endpoint declara su `new ZodValidationPipe(...)`. Aquí el cuerpo es la lista de ids que se van a borrar: sin pipe, el endpoint aceptaría cualquier cosa |
| 10 y 11 | El nivel se deduce; el árbol tiene huecos | El `level` **no se acepta del cliente** en ningún punto: se lee de la fila y se revalida. Recolgar los hijos del candidato en el destino es correcto justamente porque el árbol tiene huecos |
| 12 | `bigint` y `numeric` llegan como STRING | Los ids se comparan e indexan **como cadenas**; `dai` viaja tal cual al `snapshot` y se convierte a número **una sola vez**, en el borde de salida del DTO |
| 13 | TypeORM 1.x: criterio vacío **lanza** | Lote vacío → `BadRequestException` **antes** de TypeORM (prueba 15). El `delete` va con `{ id: In(idsAprobados) }` ya comprobado no vacío, y el `select` va como objeto por columna |
| 14 | `eslint --fix` borra aserciones necesarias | Ninguna aserción de tipo suelta en los specs: las conversiones de los dobles pasan por la función genérica `comoDependencia<T>()` |
| 17 y 18 | Guards y su orden | Los endpoints cuelgan del `TariffsController`, que ya declara `@UseGuards(SessionGuard, RolesGuard)` en ese orden y cuyo módulo importa `AuthModule`. Los **tres** llevan `@Roles(UserRole.Admin)` |
| 19 | Winston escribe a archivo rotado | Se registran el **id del lote, los conteos y el número de renglones**. Nunca las descripciones ni el `snapshot`: hay una prueba que lo fija |
| 2 | Dos pools contra la misma base | `applied_by` sólo **lee** el id que ya trae la sesión. No se intenta nada atómico entre `auth_user` y `tariffs`; `fk_cleanup_batch_author` es `ON DELETE SET NULL` para que el respaldo sobreviva a la baja del administrador |

**No aplican** (y se dice para que el `reviewer` no los busque): 1, 3, 4, 16 y 20 — esta feature no
toca `src/auth/**`, ni las columnas camelCase de `auth_*`, ni bcrypt, ni `disableSignUp`.

## 11. Estado final: `done`, y con que alcance exacto

La feature queda en **`done`**, con veredicto **APROBADO** del `reviewer` en la segunda vuelta
(`progress/review_limpiar_aranceles_que_son_sinonimos.md`, secciones 8-12), despues de corregir los
cinco hallazgos del rechazo de la primera vuelta (§12).

**La puerta del Nivel B se cumple por la segunda via, no por ejecucion.** `CHECKPOINTS.MD` admite
literalmente que el caso *"se ejecuto **(o quedo asignado a una persona)**"* con su declaracion
escrita. Los ocho casos B-C1 … B-C8 estan declarados en la §9 —que caso, que comando, contra que
base— y **asignados a Kevin (kevinmm@kata-software.com)**.

⚠️ **Que esto NO significa.** El Nivel B **no se ejecuto**: en esta maquina no hay `.env`, no existe
`sql/salida/003-datos.sql` y no hay base de arancode. **Ninguna de las 158 filas reales ha sido
tocada, ni leida.** El codigo esta probado contra el Nivel A y contra datos sembrados por la propia
suite; su comportamiento contra el catalogo real sigue sin demostrarse. *"`[OK]` no significa
probado: significa que el Nivel A paso."*

Siguen **dos preguntas de negocio abiertas**, y las dos bloquean la ejecucion: **P3** (quien firma el
informe: hace falta una persona con autoridad de negocio sobre el catalogo, no solo un administrador
tecnico) y **P9** (si existe una copia accesible de `sql/salida/003-datos.sql`). Ninguna de las dos
bloqueo esta implementacion.

**Orden de ejecucion cuando haya base, sin saltarse un paso:** resolver P9 → B-C1 y B-C2 contra la
base real en **solo lectura** → firmar el informe con la persona de P3 → respaldo `pg_dump`
**verificado que restaura** → `--solo-esquema` → B-C3 con `dryRun` → B-C4 sobre 3-5 renglones del
cubo A y su restauracion → B-C8 → anotar cada resultado en la §9 de este documento.

**Hasta que eso ocurra, la limpieza de los 158 no esta hecha: esta lista para hacerse.**

## 12. Correcciones de la revisión del 2026-09-17

`progress/review_limpiar_aranceles_que_son_sinonimos.md` dio **RECHAZADO** con cinco hallazgos. Esto
es lo que se corrigió, uno por uno. La feature sigue en **`in_review`**: el veredicto lo emite el
`reviewer`, no el `implementer`.

### H1 (GRAVE) — la restauración perdía filas de `synonyms` en silencio

**El defecto.** Al aplicar, el sinónimo propio cuyo término ya existía en el destino se **borraba**
(`repoSyn.delete`). Al restaurar, se intentaba devolverlo con un `update` sobre una fila **que ya no
existe**: 0 filas afectadas, y el contador lo sumaba como restaurado de todos modos. Tras
`apply` + `rollback`, `counts.synonyms` quedaba en `before.synonyms − skippedDuplicateSynonyms`.
Incumplía el **criterio 2** del `acceptance` y el paso 6 del diseño.

**Lo corregido, de raíz:**

1. `restaurarRenglon()` comprueba si la fila **sigue viva** (`repoSyn.findOne`) y, si no, la **recrea**
   desde el `snapshot` con `repoSyn.insert` y su **id original** — el mismo argumento que ya valía
   para el arancel: el `bigserial` sólo avanza, así que no hay colisión ni hace falta `setval`.
2. El `snapshot` de cada sinónimo guarda ahora también **`createdBy`**: sin el autor, la vuelta atrás
   dejaría una fila *parecida*, no **la misma**.
3. `restaurar()` afirma los invariantes contra **`lote.counts.before`** con
   `afirmarInvariantesRestauracion`, **todavía dentro de la transacción**: si no cuadran, **no hay
   `COMMIT`**. Es el espejo de la guarda que `aplicar()` ya tenía. La comparación de los cuatro
   conteos vive en una sola función (`descuadresDe`), que usan los dos invariantes.
4. `ResultadoRestauracionDto` **reporta lo que de verdad pasó**: `recreatedSynonyms` y
   `reassignedSynonyms` por separado, y `restoredSynonyms` como su suma. Ya no hay conteo optimista.
5. Dos pruebas nuevas de Nivel A (27 y 28) cubren el camino, con el fixture del sinónimo **borrado por
   colisión** que al fixture original le faltaba.

### H2 (GRAVE, puerta) — el Nivel B ya tiene responsable

**Asignado a Kevin (`kevinmm@kata-software.com`)** para los ocho casos B-C1 … B-C8, con su comando y
la base contra la que corre cada uno. Está en la §9. **No se simuló ni se ejecutó nada**: sigue sin
haber `.env`, sin `sql/salida/003-datos.sql` y sin base. Los ocho siguen en **Pendiente**.

### H3 (menor) — la validación que faltaba

`problemasDelRenglon()` rechaza ahora el renglón cuyo `targetTariffId` es el `tariffId` de **otro**
renglón del mismo lote. Antes salía un **500** (el invariante abortaba tras el `ON DELETE CASCADE`);
ahora sale el **400** de negocio con su motivo, como el resto de la revalidación. Prueba 29.

### H4 (menor) — `progress/current.md`

Restaurado al estado real de la feature #2 mientras siga activa. Se deja en blanco **al cerrar**, no
antes (`CHECKPOINTS.MD:122`).

### H5 (menor) — numeración

El segundo `### 3.3` es ahora **`### 3.4`**.

### Comprobación por mutación de las tres pruebas nuevas

Con las tres correcciones de código **revertidas a propósito** (el `update` ciego de la restauración,
la guarda de invariantes y la validación del destino), cayeron **exactamente** las tres pruebas
nuevas y ninguna otra:

```
● TariffSynonymCleanupService.aplicar › un destino que es a su vez candidato del mismo lote se rechaza con 400
● TariffSynonymCleanupService.restaurar › restaurar un lote con un sinonimo borrado por colision lo recrea y los conteos vuelven a counts.before
● TariffSynonymCleanupService.restaurar › si la restauracion no devuelve los conteos al estado anterior, la transaccion no se confirma
Test Suites: 1 failed, 1 total
Tests:       3 failed, 29 passed, 32 total
```

El código se **restauró** y la suite volvió a 286/286. Es la evidencia de que las pruebas nuevas
detectan el defecto que motivó el rechazo, y no pasan por casualidad.

### Verificación de Nivel A tras las correcciones

`node scripts/harness/verify.mjs`, corrida **aislada** (sin el gate de `arancode-web` en paralelo:
las salidas se entremezclan). Salida literal, sin colores ni las líneas de `ExperimentalWarning`:

```
==> CHECK 3 - feature_list.json
[OK] 6 feature(s) con estado valido (done=3, in_review=1, blocked=1, pending=1).
[OK] Feature activa: #2 limpiar_aranceles_que_son_sinonimos [in_review].
==> CHECK 3c - Trazabilidad criterio <-> test
[OK] Criterios con contrato: 16 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.
==> CHECK 5 - Compilacion (pnpm run build)
[OK] Build correcto.
==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.
==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 72 archivo(s) (0 errores, 0 advertencias).
==> CHECK 6 - Pruebas unitarias (jest --coverage)
Test Suites: 20 passed, 20 total
Tests:       286 passed, 286 total
[OK] Pruebas en verde: 286/286 tests, 0 suite(s) rota(s).
==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 88.83%, sentencias 88.2%, funciones 80.55%, ramas 70.99%.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

- **Advertencias de deuda vs. baseline:** **0 == 0**, leído de `docs/verifications.md` §4. **Ninguna
  advertencia nueva.** La única de la corrida es de **entorno** (Node 24.20.0 frente al 24.21.0 de
  `.nvmrc`) y no cuenta para el baseline.
- **Cobertura vs. piso:** medida **88.83 / 88.2 / 80.55 / 70.99** contra el piso vigente
  **84 / 84 / 76 / 67**. Holgura 4.83 / 4.2 / 4.55 / 3.99: **por debajo de los 5 puntos**, así que el
  trinquete **no** sube en esta pasada. La medición vigente sí se actualizó en `docs/verifications.md`
  §4, con su renglón fechado en el histórico.
- **Pruebas:** 283 → **286**. Sin `any`, sin `eslint-disable` nuevos, mocks tipados y un `expect`
  sobre el **resultado** en cada `it()` nuevo.
- **Sin lint ni typecheck a medias:** una iteración de formato de Prettier en el servicio, corregida
  con `pnpm run lint`. Ningún `eslint-disable`.

### Archivos tocados en esta pasada

| Archivo | Qué |
|---|---|
| `src/tariffs/tariff-synonym-cleanup.service.ts` | `restaurarRenglon()` recrea o reasigna; `afirmarInvariantesRestauracion`; `descuadresDe`; `problemasDelRenglon()` con la guarda de H3; el `snapshot` guarda `createdBy` |
| `src/tariffs/dto/tariff-cleanup.dto.ts` | `recreatedSynonyms` y `reassignedSynonyms` en el resultado de la restauración; `createdBy` en `RespaldoCandidato.synonyms` |
| `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | Los dobles distinguen la fila viva de la borrada (`sinonimosVivos`, `findOne` por id, `insert`); pruebas 27, 28 y 29 |
| `feature_list.json` | Tres entradas nuevas en el `tdd_contract` (criterios 2, 2 y 3). `status` **sigue** en `in_review` |
| `progress/impl_limpiar_aranceles_que_son_sinonimos.md` | §2, §3.4, §7, §9, §12 |
| `progress/current.md` | H4 |

---

## 13. El defecto que encontró el Nivel B (2026-09-18)

CI falló en el job `nivel-b-e2e`, en **B-C3**, con:

```
POST /api/tariffs/synonym-candidates/rollback -> 409: foreign_key_violation fk_synonyms_tariff
expected 200 "OK", got 409 "Conflict"
```

### Cómo se diagnosticó: reproduciendo, no razonando

Se reprodujo en local con `node scripts/e2e-docker.mjs` (mismo fallo, mismo caso) y se **instrumentó**
el servicio para medir en vez de deducir. La salida:

```
[DIAG] snapshot.id=6 (string) | renglon.tariffId=6 (string) | existe tras insert=NO
[DIAG] id esperado=6 | filas con ese code=[{"id":"7","code":"9901.11.00.001"}]
```

Los ids del respaldo eran correctos. La fila reinsertada **quedó con el id 7**.

### La causa

`repoTariff.insert({ id, ... })` **no conserva el id**: sobre una columna `@PrimaryGeneratedColumn`,
TypeORM descarta el valor que se le pasa y deja que la secuencia asigne otro.

El 23503 era solo el **síntoma** —devolver los sinónimos a un `tariff_id` que ya no existía—. El daño
de fondo es peor y no lo describe el error: **la vuelta atrás dejaba una copia con otra identidad, no
la fila original.** Cualquier referencia externa a ese id quedaba rota, y el criterio 2 de
`acceptance` —*"se puede volver al estado anterior"*— no se cumplía aunque los conteos hubieran
cuadrado.

### Por qué ninguna prueba de Nivel A podía verlo

Es comportamiento del **ORM contra el motor**. Un mock de `insert` registra la llamada con el id que
se le pasó y devuelve lo que se le diga: confirma que el código *pidió* conservar el id, no que el id
se haya conservado. Esta es exactamente la clase de defecto por la que el Nivel B no se sustituye.

### La corrección

`INSERT` con SQL explícito, en los **dos** sitios que reinsertan con id propio:

1. **El arancel** — el que B-C3 destapó.
2. **El sinónimo recreado tras un choque con `uq_synonyms_tariff_desc`** — el mismo defecto, **latente**,
   porque B-C3 no recorre ese camino: solo ocurre cuando el término del candidato coincide con uno que
   el destino ya tiene. Se buscó a propósito, tras entender la causa, en vez de corregir solo lo que
   falló.

Y se agregó **B-C5**, que fuerza el choque y afirma que el sinónimo vuelve **con su id original** —no
solo que el conteo cuadre—. Sin ese caso, el defecto habría reaparecido el día que dos términos
coincidieran, que es el caso probable y no el raro.

### Resultado

`node scripts/e2e-docker.mjs` → **20/20 en verde**, incluido B-C5.

Registrado en la bitácora de pruebas negativas (`docs/verifications.md` §5), que es donde vive este
tipo de hallazgo.

---

## 14. Ensayo completo contra una copia del catálogo real (2026-09-18)

Kevin señaló que **sí existe el catálogo real**: `raulzpxr_arancode.sql`, el volcado MySQL del sistema
heredado. Con él se montó una copia desechable en PostgreSQL y se ejecutó lo que estaba pendiente.

> ⚠️ **Nada de esto tocó producción.** Se convirtieron **sólo** `tariffs` y `synonyms` — `users`,
> `usermeta`, `auth_tokens` y `roles` traen credenciales y no se leyeron—, se cargaron en el
> PostgreSQL efímero de `compose.yaml` y el contenedor se borró al terminar.

### Lo que la conversión encontró antes de cargar nada

El validador se detuvo con **137 pares `(tariff_id, description)` repetidos**, que el
`uq_synonyms_tariff_desc` del esquema nuevo rechaza y el viejo no tenía. Son **200 filas**: se
deduplicó conservando la de menor id —la primera capturada— y se reportó el conteo. De 3,054
sinónimos quedaron **2,854**. Todo lo demás entró limpio: descripciones presentes, niveles en 1..5,
padres existentes, sin autopadres, códigos únicos y `dai` dentro de `numeric(6,2)`.

La carga cuadró con lo documentado: **11,306 aranceles** y **11,207 relaciones padre-hijo** — que es
11,048 deducibles del código + los 158 irregulares + la fila sin código.

### Casos ejecutados

| Caso | Resultado |
|---|---|
| **B-C1** | **158** candidatos. Cubos **A=72, B=86, C=0, D=0** |
| **B-C2** | **86** con sinónimos propios; **0** con hijos propios; 0 con DAI capturado |
| **B-C3** | `dryRun` sobre los 158: conteos esperados, base intacta |
| **B-C4** | Aplicar y **revertir los 158 completos**: conteos exactos de vuelta |
| **B-C6** | `--solo-esquema` dos veces sobre base poblada: reejecutable |
| **B-C7** | Término migrado encontrado por `scope=synonyms`, **sin acentos**, con los GIN **sin reconstruir** |

**B-C8 sigue pendiente**: es la corrida sobre la base de producción y exige la firma del informe.

### La validación que más vale: el rollback a escala

```
restoredTariffs: 158   recreatedSynonyms: 106   reassignedSynonyms: 66
counts: tariffs 11306, synonyms 2854, orphanTariffs 99, levelFiveOnLevelFive 158
```

Idénticos a `counts.before`. Y las **identidades** se conservaron, no sólo los conteos: el candidato
`11302` volvió con su id, su código `0105.94.00.001` y su padre `3392`; no quedaron ids de sinónimo
duplicados; y el máximo de `synonyms.id` siguió siendo **3121**, así que la secuencia no filtró ids
nuevos.

**Los 106 recreados son exactamente el camino donde vivía el defecto del §13.** No era el caso raro:
es el **62%** de los 172 sinónimos propios. Sin esa corrección, la vuelta atrás habría perdido 106
filas en silencio, contándolas como restauradas.

### El hallazgo que abre la feature #7

El `dryRun` reveló `skippedDuplicateSynonyms: 106`, pero **el informe no lo dice**. Su `summary` trae
`withCollision: 0`, y es correcto en lo que mide —ningún candidato choca con un término del padre,
`skippedDuplicateTerms: 0`—, pero **no existe ningún campo que informe cuántos sinónimos propios
chocarán con los del destino**, y ésos se borran.

Quien firma ve *"se mueven 158 aranceles"* y no ve *"y además desaparecen 106 términos"*. Son
recuperables por `rollback`, pero debe saberlo **antes**. Queda como **feature #7**
(`el_informe_revela_los_sinonimos_que_se_borraran`).

### La corrección del arancel 8685 (feature #3), ensayada de punta a punta

Contra la misma copia: `SIN-CODIGO-8685` → **`7307.22.00.000`**, nivel 5, padre 793, **4 sinónimos
intactos**, 0 filas con el prefijo. La vuelta atrás desde `respaldo_arancel_8685` devolvió el estado
anterior y se pudo reaplicar. Los tres hermanos quedaron consistentes y comparten `dai = 5.00`, que es
una corroboración más de que la fila pertenece a ese grupo.
