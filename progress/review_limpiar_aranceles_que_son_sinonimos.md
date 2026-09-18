# Revisión — feature #2 `limpiar_aranceles_que_son_sinonimos`

| | |
|---|---|
| **Rol** | `reviewer` (independiente, adversarial) |
| **Fecha** | 2026-09-17 |
| **Estado revisado** | `in_review` |
| **Veredicto** | **RECHAZADO** |

---

## 1. Nivel A — el gate, corrido por el revisor

`node scripts/harness/verify.mjs` en `C:\Users\nivek\Desktop\Arancelario\arancode-api`, **exit 0**.
Salida literal (sin colores ni las líneas de `ExperimentalWarning`):

```
== verify.mjs - gate automatico (Nivel A) ==
Raiz: C:\Users\nivek\Desktop\Arancelario\arancode-api

==> CHECK 1 - Archivos base del harness
[OK] Los 25 archivos base existen.

==> CHECK 1b - Toolset de los subagentes
[OK] Toolsets revisados: 4 agente(s).

==> CHECK 2 - Version de Node

==> CHECK 3 - feature_list.json
[OK] 6 feature(s) con estado valido (done=3, in_review=1, blocked=1, pending=1).
[OK] Feature activa: #2 limpiar_aranceles_que_son_sinonimos [in_review].

==> CHECK 3b - Bandera needs_design
[OK] Todas las features estan clasificadas con needs_design.

==> CHECK 3c - Trazabilidad criterio <-> test
[OK] Criterios con contrato: 16 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.

==> CHECK 3d - Evidencia RED
[OK] 3 feature(s) tdd:true revisada(s).

==> CHECK 3e - TDD obligatorio
[OK] Todas las features son tdd:true (exentas legacy declaradas: 1).

==> CHECK 4 - Higiene de src/ y test/
[OK] 46 archivo(s) .ts de produccion sin codigo de depuracion.
[OK] 21 archivo(s) de prueba sin .only ni tests deshabilitados.

==> CHECK 5 - Compilacion (pnpm run build)
$ nest build
[OK] Build correcto.

==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.

==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 72 archivo(s) (0 errores, 0 advertencias).

==> CHECK 6 - Pruebas unitarias (jest --coverage)

Test Suites: 20 passed, 20 total
Tests:       283 passed, 283 total
Snapshots:   0 total
Time:        9.849 s, estimated 10 s
Ran all test suites.
Test results written to: coverage\harness\jest.json
[OK] Pruebas en verde: 283/283 tests, 0 suite(s) rota(s).

==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 88.46%, sentencias 87.85%, funciones 79.9%, ramas 70.56%.

[INFO] TODO/FIXME en src/ (1): src/config/env.validation.ts:4. Deben citar su contexto.
[INFO] Nivel B (NO lo prueba este script): comportamiento contra PostgreSQL real, el ciclo completo
de sesion de better-auth, la carga del esquema y de los 11,306 aranceles, la coherencia de la
jerarquia parent_id/level, la importacion de Excel, y el contrato publicado en /api/docs.
[WARN] (entorno) Node 24.20.0: cumple la linea 24 LTS pero .nvmrc acuerda 24.21.0.

[BASELINE] 0 advertencias de deuda == baseline 0.

[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

- **Advertencias de deuda vs. baseline:** **0 == 0**, leído de `docs/verifications.md` §4 (línea base
  medida el 2026-09-17). Ninguna advertencia nueva. La única de la corrida es **de entorno** (parche de
  Node) y no cuenta para el baseline.
- **Cobertura vs. piso:** medida **88.46 / 87.85 / 79.9 / 70.56** contra el piso **84 / 84 / 76 / 67**.
  El trinquete se subió correctamente y **coincide en los dos lugares**:
  `feature_list.json → rules.cobertura_minima` y `docs/verifications.md` §4, con su renglón fechado en
  el histórico y su motivo. Verificado uno contra otro, campo por campo.
- **Nota de entorno, no imputable a la feature:** una primera corrida quedó con la salida entremezclada
  con la de un gate de `arancode-web` (`vite build`, `vitest`, `Feature activa: #8`). Se repitió el
  gate de forma aislada y el resultado es el de arriba. Conviene no correr dos gates a la vez.

**Nivel A: cumplido.**

---

## 2. Disciplina TDD

| Punto | Resultado |
|---|---|
| **Evidencia RED presente** | Sí, §3.1 y §3.2 de `progress/impl_limpiar_aranceles_que_son_sinonimos.md` |
| **Literal y creíble** | Sí. Fallo reconocible (`FAIL`, `7 failed`, `error TS2307` / `TS2339`). Menciona **los dos** archivos de Nivel A de la batería. Aritmética coherente: 254 = 283 − 29 (la suite del servicio no carga) |
| **`red_modo: nuevo` correcto** | Sí: el código de producción no existía en disco |
| **Comprobación por mutación (extra)** | Creíble y bien elegida: se quitó el `UPDATE` que reasigna los sinónimos propios y cayeron exactamente las dos pruebas de orden |
| **Trazabilidad (CHECK 3c, verificada por el revisor con grep, una por una)** | **26/26**. Los 3 criterios de `acceptance` tienen entrada en `tdd_contract`, y el texto de cada `it()` existe **literal** en el archivo declarado. Ningún criterio en `pendiente` |
| **Los tests prueban resultado** | Sí. Revisados uno por uno: afirman `reassignedSynonyms`, `createdSynonyms`, `skippedDuplicateTerms`, el argumento exacto de `update` / `delete` / `save`, `invocationCallOrder` y el tipo de excepción. No hay ningún `it()` que se limite a comprobar la ausencia de excepción |
| **Mocks tipados** | Sí. Sin `any`, sin `as jest.Mock`, sin `eslint-disable` nuevos. El único `as unknown as` vive en `comoDependencia<T>()` (`src/tariffs/tariff-synonym-cleanup.service.spec.ts:112`) con su motivo escrito al lado (acoplamiento 14) |
| **Nivel B no simulado con mocks** | Correcto. `test/app.e2e-spec.ts` siembra con SQL directo contra PostgreSQL real y se omite sola sin `DB_*` / `AUTH_SECRET`. **No hay ningún Nivel B disfrazado de Nivel A** |

---

## 3. Hallazgos por criterio

| Criterio | Test que lo cubre | Resultado |
|---|---|---|
| 1 — informe que no modifica nada | T1–T7 (A) + B-C1 | **OK.** Lectura pura demostrada; `@Roles(Admin)`; rutas antes de `:id` |
| 2 — transaccional y **reversible** | T9–T15 (A) + B-C3 | **DEFECTUOSO** — ver hallazgo **H1** |
| 3 — ningún sinónimo se pierde | T17–T23, T25, T26 (A) + B-C4 | **PARCIAL.** El camino de `apply` es correcto; el de `rollback` pierde filas (**H1**) |

### H1 — GRAVE. La restauración no devuelve al estado anterior: pierde filas de `synonyms` en silencio

- `src/tariffs/tariff-synonym-cleanup.service.ts:378` — al aplicar, un **sinónimo propio del
  candidato** cuyo término ya existe en el destino se **BORRA**
  (`await repoSyn.delete({ id: sinonimo.id })`) y se cuenta en `skippedDuplicateSynonyms`.
- `src/tariffs/tariff-synonym-cleanup.service.ts:269-272` — al restaurar, **todos** los sinónimos del
  `snapshot` se devuelven con
  `await repoSyn.update({ id: sinonimo.id }, { tariffId: renglon.tariffId })`. Esa fila **ya no
  existe**: el `UPDATE` afecta 0 filas, el sinónimo **nunca se recrea**, y `restoredSynonyms++`
  (línea **271**) lo cuenta como restaurado de todas formas.

**Consecuencia.** Tras `apply` + `rollback`, `counts.synonyms` queda en
`before.synonyms − skippedDuplicateSynonyms`. Incumple el criterio 2 de `acceptance` —*"La operación es
transaccional y reversible: se puede volver al estado anterior desde un respaldo"*— y el **paso 6** del
apartado *"Cómo se restaura"* del diseño (`progress/design_limpiar_aranceles_que_son_sinonimos.md:418`),
que exige que los conteos vuelvan a ser **exactamente** los de `counts.antes`.

**Lo que lo agrava:**

1. Es **silencioso**. `ResultadoRestauracionDto` no tiene ningún campo que lo reporte:
   `notRecreatedDuplicateTerms` (`tariff-synonym-cleanup.service.ts:239`) cuenta **sólo** el término
   propio del candidato (`createdSynonymId === null`), que es otro caso distinto.
2. `restaurar()` **nunca compara** sus conteos contra `lote.counts.before`. A diferencia de `aplicar()`,
   que sí afirma invariantes antes del `COMMIT` (`afirmarInvariantes`,
   `tariff-synonym-cleanup.service.ts:436`), la restauración no tiene guarda alguna: nada detecta el
   descuadre.
3. **El dato para recrearlo sí está en el respaldo.** El `snapshot` guarda
   `{ id, description, isActive }` por sinónimo (`tariff-synonym-cleanup.service.ts:575`). Simplemente
   no se usa.
4. **Ninguna prueba de Nivel A lo cubre.** El fixture `renglonDelLote`
   (`src/tariffs/tariff-synonym-cleanup.service.spec.ts:715-735`) sólo lleva un sinónimo que fue
   **reasignado**, nunca uno borrado por colisión. Falta la prueba *"restaurar un lote que tuvo colisión
   de sinónimo propio recupera el sinónimo borrado"*. El caso de `apply` sí está probado (T26,
   `src/tariffs/tariff-synonym-cleanup.service.spec.ts:676`, que afirma `sinonimos.delete` llamado con
   `{ id: '9001' }`). Es decir: **el borrado está especificado y probado; su reversión no**.
5. Es una **desviación no declarada**. El §7 del documento de implementación lista tres desviaciones y
   ninguna es ésta, y `CHECKPOINTS.MD` no admite desviaciones silenciosas.

### H2 — GRAVE (puerta). El Nivel B está declarado pero **no está asignado a ninguna persona**

`CHECKPOINTS.MD:40` admite la puerta con *"El caso se ejecutó **(o quedó asignado a una persona)**"*.
Aquí no se ejecutó — y eso es correcto y está bien explicado: es un hecho del entorno, no una omisión.
No hay `.env`, no existe `sql/salida/003-datos.sql` y no hay base de arancode en esta máquina. Pero
tampoco quedó asignado:

> `progress/impl_limpiar_aranceles_que_son_sinonimos.md`, §9:
> **Asignado a:** persona con acceso a la base real — **pendiente de designar (es la pregunta P3 del
> diseño, abierta)**.

El resto de la declaración **sí está completa y es de buena calidad**: los ocho casos B-C1…B-C8, cada
uno con qué prueba, el comando, contra qué base y su resultado (*Pendiente*), las tres precondiciones
y el orden para cerrarlos. Lo único que falta es **nombrar al responsable**. Con la persona escrita
—**Kevin**— esta puerta queda cumplida sin tocar una sola línea de código.

### H3 — MENOR. Un destino que es, a su vez, candidato del mismo lote no se rechaza

`bloquearYRevalidar` (`src/tariffs/tariff-synonym-cleanup.service.ts:511-520`) sólo rechaza
`item.tariffId === item.targetTariffId`. No rechaza que el `targetTariffId` de un renglón sea el
`tariffId` de **otro** renglón del mismo lote. Es un caso plausible, no teórico: `suggestedTargetId` es
el padre actual (`tariff-synonym-cleanup.service.ts:700`) y en los datos hay cadenas nivel 5 → nivel 5
→ nivel 5, así que padre e hijo pueden salir **los dos** en el informe y aprobarse juntos.

**No hay corrupción de datos:** el `DELETE` del destino dispara el `ON DELETE CASCADE` sobre los
sinónimos recién movidos, `afirmarInvariantes` descuadra y la transacción no confirma. Pero la persona
recibe un **500** (`InternalServerErrorException`) en vez del **400** de negocio con su motivo, que es
lo que produce el resto del método. Es una guarda de una línea en la revalidación.

### H4 — MENOR. `progress/current.md` se reseteó a la plantilla con la feature todavía activa

El gate reporta `Feature activa: #2 limpiar_aranceles_que_son_sinonimos [in_review]` y `current.md`
dice *"sin feature activa"*. `CHECKPOINTS.MD:122` pide resetearlo **al cerrar**, y la feature no está
cerrada. El resumen sí quedó correctamente en `progress/history.md`.

### H5 — MENOR (redacción). Dos secciones con el mismo número

`progress/impl_limpiar_aranceles_que_son_sinonimos.md` tiene **dos** apartados `### 3.3`: la
comprobación por mutación y el gate en fase `red`.

---

## 4. Lo que sí quedó bien (verificado en disco, no aceptado del documento)

- **Acoplamientos de `synonyms`:** los sinónimos propios se reasignan **antes** del `DELETE`
  (`tariff-synonym-cleanup.service.ts:376-383` frente al `delete` de la línea **412**), y la prueba T25
  lo fija por `invocationCallOrder`. La colisión con `uq_synonyms_tariff_desc` se **comprueba antes**
  con `repoSyn.exists(...)` (`:374` y `:393`) en vez de atrapar un 23505, que abortaría la transacción
  entera. Correcto, y argumentado en el propio código.
- **Orden de rutas:** las tres rutas nuevas se declaran **antes** de `@Get(':id')`
  (`src/tariffs/tariffs.controller.ts:187-262`; `@Get(':id')` en la **264**), con la prueba
  `las rutas de limpieza se declaran antes de la ruta por id` que lo comprueba sobre los metadatos, no
  sobre la lectura del archivo.
- **`@Roles(UserRole.Admin)` en los tres endpoints**, incluido el informe (que es lectura), más la
  tabla `it.each` de `src/tariffs/tariffs.controller.spec.ts:92-106`, que enumera los nueve endpoints
  de escritura.
- **Cada endpoint con su `ZodValidationPipe`**; un solo esquema de zod por contrato
  (`src/tariffs/dto/tariff-cleanup.dto.ts`); sin `@ApiBearerAuth`; el controlador **no** arma
  envoltorio propio y los errores salen por el `HttpExceptionFilter`.
- **La entidad no sale por la API:** `aCandidato()` (`tariff-synonym-cleanup.service.ts:690`)
  **enumera** campo por campo lo que sale y deja fuera `created_by` a propósito, con una prueba que lo
  fija (`no expone el identificador de quien capturo el arancel en el informe`).
- **Esquema:** el documento dice **qué** se editó en `sql/001-esquema.sql` (las dos tablas de respaldo,
  con `CREATE TABLE IF NOT EXISTS` para no romper la reejecutabilidad), **cómo se aplica**
  (`pnpm run db:cargar -- --solo-esquema`) y que **no obliga** a reconstruir los índices de trigramas,
  porque no se tocó `arancode_normalizar` ni `normalizarTermino`. `synchronize` sigue apagado y no se
  tocó. Cumple `CHECKPOINTS.MD:87-89`.
- **Dato sensible:** ninguno. Sin hashes, secretos ni cadenas de conexión en código, respuestas,
  bitácora, documentación ni archivos de prueba. La bitácora registra id de lote y conteos, con una
  prueba que fija que **no** vuelca descripciones ni respaldos.
- **TypeORM 1.x:** lote vacío → `BadRequestException` antes de tocar el repositorio
  (`tariff-synonym-cleanup.service.ts:167`); `delete({ id: In(ids) })` con la lista ya comprobada no
  vacía; `select` como objeto por columna.

### Sobre las tres desviaciones declaradas (§7 del documento)

| Desviación | Juicio |
|---|---|
| Llaves del resumen y del resultado en **inglés** | **Razonable y bien justificada.** El contrato público en inglés es regla de la casa y la tabla por renglón del diseño ya estaba en inglés; unificar es lo correcto. No esconde nada |
| Contabilidad de `synonyms` = `antes + creados − borradosPorDuplicado` | **Razonable en `apply`**: reasignar con un `UPDATE` no mueve el conteo, y la fórmula del diseño suponía borrar y reinsertar. **Pero es justo aquí donde asoma H1:** al cambiar el modelo de "borrar y reinsertar" a "reasignar", el caso de la colisión dejó de tener vuelta atrás, y eso no se revisó del lado de la restauración |
| Informe que pagina y filtra por cubo **en memoria** | **Razonable.** El cubo es un cálculo de la aplicación; filtrar y paginar en SQL dejaría `summary` e `items` contando universos distintos. El conjunto está cerrado en 158 filas, y el `summary` se mide siempre sobre el total, que es lo correcto |

---

## 5. Nivel B

**Declarado: sí, y con buen detalle — pero incompleto.** Ocho casos (B-C1…B-C8) con su objetivo, su
comando, la base contra la que corre y su resultado (*Pendiente*); tres precondiciones (respaldo
`pg_dump` **verificado**, `--solo-esquema` aplicado, ventana sin capturistas) y el orden para cerrarlos.
Tres de ellos están **automatizados** en `test/app.e2e-spec.ts` contra el PostgreSQL desechable de
`compose.yaml`, con SQL real y limpieza acotada por prefijo. **Ninguno se simuló con un mock.**

**Lo que falta:** nombrar a la persona responsable (H2).

---

## 6. Veredicto

# RECHAZADO

**Motivo.** Dos puertas sin cumplir:

1. **H1** — el criterio 2 de `acceptance` (*"reversible: se puede volver al estado anterior"*) **no se
   cumple** en el caso de colisión de sinónimo propio: la restauración pierde esas filas, las cuenta
   como restauradas y no lo reporta. Es una desviación del diseño **no declarada**, sin prueba que la
   cubra, y es exactamente el modo de falla que este harness existe para impedir: una pérdida de datos
   silenciosa con el Nivel A en verde.
2. **H2** — el Nivel B no se ejecutó (correcto: es imposible en esta máquina) **y tampoco quedó
   asignado a una persona**, que es la otra mitad que `CHECKPOINTS.MD:40` admite.

El Nivel A está impecable y la disciplina TDD es sólida: gate `[OK]`, trazabilidad 26/26 literal,
evidencia RED creíble, tests que prueban resultado, mocks tipados, acoplamientos atendidos y trinquete
de cobertura subido y coherente en los dos lugares. El rechazo es por el fondo, no por la forma.

## 7. Lista accionable, en orden de gravedad

1. **[H1, bloqueante]** Que la restauración recree el sinónimo propio borrado por colisión. El
   `snapshot` ya guarda `{ id, description, isActive }`: reinsertarlo con su `tariff_id` original si ya
   no existe. Añadir su conteo al `ResultadoRestauracionDto` para que no sea silencioso. Archivo:
   `src/tariffs/tariff-synonym-cleanup.service.ts:269-272`.
2. **[H1, bloqueante]** Añadir a `restaurar()` la guarda que le falta: comparar los conteos finales
   contra `lote.counts.before` **todavía dentro de la transacción** y no confirmar si no cuadran — el
   mismo patrón que `afirmarInvariantes` ya aplica en `aplicar()`
   (`src/tariffs/tariff-synonym-cleanup.service.ts:436`).
3. **[H1, bloqueante]** Añadir a `src/tariffs/tariff-synonym-cleanup.service.spec.ts` la prueba de
   Nivel A que falta: restaurar un lote que tuvo colisión de sinónimo propio, y afirmar que la fila
   vuelve a existir y que los conteos regresan a `counts.before`. Registrarla en el `tdd_contract` del
   criterio 2 y demostrar su rojo antes de corregir.
4. **[H2, bloqueante]** Escribir el responsable del Nivel B en la §9 de
   `progress/impl_limpiar_aranceles_que_son_sinonimos.md`: **Asignado a: Kevin**, con los ocho casos
   B-C1…B-C8 a su nombre. Es la única pieza que le falta a una declaración por lo demás completa.
5. **[H3]** Rechazar con `BadRequestException` el renglón cuyo `targetTariffId` sea el `tariffId` de
   otro renglón del mismo lote (`src/tariffs/tariff-synonym-cleanup.service.ts:511-520`), para que el
   caso salga como 400 de negocio y no como 500 por descuadre de invariantes.
6. **[H4]** Devolver `progress/current.md` al estado de la feature activa mientras siga en `in_review`.
7. **[H5]** Renumerar el segundo `### 3.3` del documento de implementación.

Puntos 1 a 4: bloqueantes. Puntos 5 a 7: se corrigen en la misma pasada.

La feature queda en **`in_review`**. `feature_list.json` **no se modificó**.

---
---

# Segunda vuelta — re-revisión tras las correcciones

| | |
|---|---|
| **Rol** | `reviewer` (independiente, adversarial) |
| **Fecha** | 2026-09-17 |
| **Estado revisado** | `in_review` (vuelta de correcciones de los hallazgos H1–H5) |
| **Veredicto** | **APROBADO** |

> Nada de lo que sigue se aceptó del reporte del `implementer`. Cada punto se verificó leyendo el
> código en disco, corriendo el gate y —para la evidencia por mutación— **rompiendo el código a
> propósito** y volviendo a correr la batería.

## 8. Nivel A — el gate, corrido de nuevo por el revisor

Se comprobó primero que **ningún otro gate estuviera corriendo** (`Get-CimInstance Win32_Process`
sobre `node`: sólo el puente de SonarLint de VS Code, ni `vite` ni `vitest` del repo hermano). La
corrida es aislada. `pnpm run harness:verify` en `C:\Users\nivek\Desktop\Arancelario\arancode-api`,
**exit 0**. Salida literal (sin colores ni las líneas de `ExperimentalWarning`):

```
$ node scripts/harness/verify.mjs
== verify.mjs - gate automatico (Nivel A) ==
Raiz: C:\Users\nivek\Desktop\Arancelario\arancode-api

==> CHECK 1 - Archivos base del harness
[OK] Los 25 archivos base existen.

==> CHECK 1b - Toolset de los subagentes
[OK] Toolsets revisados: 4 agente(s).

==> CHECK 2 - Version de Node

==> CHECK 3 - feature_list.json
[OK] 6 feature(s) con estado valido (done=3, in_review=1, blocked=1, pending=1).
[OK] Feature activa: #2 limpiar_aranceles_que_son_sinonimos [in_review].

==> CHECK 3b - Bandera needs_design
[OK] Todas las features estan clasificadas con needs_design.

==> CHECK 3c - Trazabilidad criterio <-> test
[OK] Criterios con contrato: 16 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.

==> CHECK 3d - Evidencia RED
[OK] 3 feature(s) tdd:true revisada(s).

==> CHECK 3e - TDD obligatorio
[OK] Todas las features son tdd:true (exentas legacy declaradas: 1).

==> CHECK 4 - Higiene de src/ y test/
[OK] 46 archivo(s) .ts de produccion sin codigo de depuracion.
[OK] 21 archivo(s) de prueba sin .only ni tests deshabilitados.

==> CHECK 5 - Compilacion (pnpm run build)
$ nest build
[OK] Build correcto.

==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.

==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 72 archivo(s) (0 errores, 0 advertencias).

==> CHECK 6 - Pruebas unitarias (jest --coverage)

Test Suites: 20 passed, 20 total
Tests:       286 passed, 286 total
Snapshots:   0 total
Time:        9.367 s
Ran all test suites.
Test results written to: coverage\harness\jest.json
[OK] Pruebas en verde: 286/286 tests, 0 suite(s) rota(s).

==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 88.83%, sentencias 88.2%, funciones 80.55%, ramas 70.99%.

[INFO] TODO/FIXME en src/ (1): src/config/env.validation.ts:4. Deben citar su contexto.
[INFO] Nivel B (NO lo prueba este script): comportamiento contra PostgreSQL real, el ciclo completo
de sesion de better-auth (alta de cookie, revocacion, hash bcrypt con prefijo 2y), la carga del
esquema y de los 11,306 aranceles, la coherencia de la jerarquia parent_id/level, la importacion de
Excel, y el contrato publicado en /api/docs. Se DECLARA en progress/impl_<name>.md; no se sustituye.
Ver docs/verifications.md.
[WARN] (entorno) Node 24.20.0: cumple la linea 24 LTS pero .nvmrc acuerda 24.21.0. Actualiza el
parche para trabajar con la misma version que el resto del equipo y que CI.

[BASELINE] 0 advertencias de deuda == baseline 0.

[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

- **Advertencias de deuda vs. baseline:** **0 == 0**, leído de `docs/verifications.md` §4 (no de
  memoria). Ninguna advertencia nueva. La única de la corrida es **de entorno** (parche de Node) y no
  cuenta para el baseline.
- **Cobertura vs. piso:** medida **88.83 / 88.2 / 80.55 / 70.99** contra el piso **84 / 84 / 76 / 67**.
  El piso **coincide campo por campo** entre `feature_list.json → rules.cobertura_minima`
  (`lineas 84, sentencias 84, funciones 76, ramas 67`) y la §4 de `docs/verifications.md`.
- **El trinquete NO subió, y está bien:** la holgura es **4.83 / 4.2 / 4.55 / 3.99**, por debajo de
  los **5 puntos** que la §4 (*"Cuando el conteo se mueve"*) exige para subir el piso, y el criterio
  pide holgura ≥ 5 en las **cuatro** métricas. Aquí ninguna la alcanza. El renglón fechado del
  histórico se agregó con su motivo y la fila *"Cobertura medida"* se actualizó a 88.83 / 88.2 /
  80.55 / 70.99 (286 pruebas). Criterio bien aplicado; ningún piso se bajó.

**Nivel A: cumplido.**

## 9. Los cinco hallazgos, uno por uno

### H1 — **CORREGIDO**, y verificado de raíz

**a) La recreación usa el respaldo y no reinventa nada.**
`src/tariffs/tariff-synonym-cleanup.service.ts:343-357`: se consulta si la fila vive
(`repoSyn.findOne({ where: { id: sinonimo.id } })`) y, si devuelve `null`, se **reinserta** con
`id`, `tariffId: renglon.tariffId`, `description`, `isActive` y `createdBy` tomados **todos** del
`snapshot`. No hay ningún valor inventado: ni `is_active` forzado a `true`, ni `created_by` sustituido
por el administrador que restaura, ni `description` recalculada. El `createdBy` se captura al
respaldar, en `respaldar()` (`:618`), es decir **antes** del borrado — que es el único momento en que
existe. La fila que vuelve es **la misma**, no una parecida.

**b) El id original no rompe la secuencia ni choca con `uq_synonyms_tariff_desc`.** Verificado contra
el DDL, no contra el comentario del código:

- `sql/001-esquema.sql:250` — `id bigserial PRIMARY KEY`. El `bigserial` sólo avanza y el id ya había
  sido asignado, así que la secuencia está por delante: insertar explícitamente no la retrocede ni
  colisiona, y no hace falta `setval`. Es el mismo argumento que ya valía para `repoTariff.insert`.
- `sql/001-esquema.sql:263` — `CONSTRAINT uq_synonyms_tariff_desc UNIQUE (tariff_id, description)`.
- `sql/001-esquema.sql:258` — `CONSTRAINT fk_synonyms_tariff FOREIGN KEY (tariff_id) … ON DELETE CASCADE`.

**Sobre el escenario que había que pensar** —*"¿y si entre el `apply` y el `rollback` alguien creó a
mano un sinónimo con esa misma `(tariff_id, description)`?"*— la respuesta es que **no puede ocurrir**,
y la razón es el FK: el `tariff_id` al que se recrea el sinónimo es el del **candidato**, que el
`apply` **borró**. Nadie puede insertar un sinónimo que apunte a una fila de `tariffs` que no existe;
la llave foránea lo rechaza. Y al restaurar, el arancel se reinserta **antes** que sus sinónimos
(`:326-336` frente a `:342`), así que llega vacío de términos: los únicos que recibe son los del
`snapshot`, que entre sí ya eran únicos porque la restricción existía cuando se guardaron. Por eso
**es correcto** que aquí no haya un `exists()` previo como sí lo hay en el camino de `aplicar()`
(`:440` y `:452`): allá el destino es una fila **viva** con términos propios y la colisión es real;
aquí el arancel acaba de nacer. Un `exists()` de adorno habría sido ruido. Y si aun así se diera un
23505, abortaría la restauración entera sin confirmar — que es el lado seguro del error, no la
pérdida silenciosa que motivó el rechazo.

**c) El invariante se afirma dentro de la transacción y de verdad impide el COMMIT.**
`:264` llama a `afirmarInvariantesRestauracion(lote.counts.before, counts, cuenta.editedSynonyms)`
**dentro** del callback de `dataSource.transaction`, **antes** del `repoLote.update(... restoredAt)`
(`:266`). La función (`:880-899`) compara los cuatro conteos contra `counts.before` y **lanza**
`InternalServerErrorException`: no registra, no advierte, **lanza**. Lanzar dentro del callback hace
que TypeORM emita `ROLLBACK`. La comparación vive en `descuadresDe` (`:857`), compartida con
`afirmarInvariantes` de `aplicar()` (`:829`), así que no hay dos aritméticas que se puedan desfasar.
La única diferencia admitida es `+ editados` (el sinónimo que alguien editó después y que no se
destruye), y va con su conteo propio en el DTO.

Comprobé además que el invariante **cubre más de lo que el hallazgo pedía**: si un hijo del candidato
desapareciera entre el `apply` y el `rollback`, `after.tariffs` quedaría en 11 305 frente a los 11 306
de `before` y la restauración tampoco confirmaría. El mismo modo de falla de H1, cerrado para las
cuatro magnitudes.

**d) El DTO ya no miente.** `src/tariffs/dto/tariff-cleanup.dto.ts:182` `recreatedSynonyms`, `:184`
`reassignedSynonyms`, `:175` `restoredSynonyms` documentado como la **suma** de los dos, y
`src/tariffs/tariff-synonym-cleanup.service.ts:267` la calcula así. Se acabó el conteo optimista:
`restoredSynonyms++` sobre un `update` de 0 filas ya no existe. `RespaldoCandidato.synonyms` (`:227`
del DTO) gana `createdBy`, y **no sale por la API**: el `snapshot` vive en la columna `jsonb` y el
resultado de la restauración sólo devuelve ids de lote y conteos.

**e) T27 y T28 ejercitan de verdad el camino, y no pasarían sin la corrección.** Esto **no** se aceptó
del documento: se comprobó **rompiendo el código**. Se revirtieron a propósito las tres correcciones
(el `update` ciego en lugar de recrear, la llamada al invariante de restauración y la guarda de H3) y
se corrió la batería del servicio:

```
  ● TariffSynonymCleanupService.aplicar › un destino que es a su vez candidato del mismo lote se rechaza con 400
  ● TariffSynonymCleanupService.restaurar › restaurar un lote con un sinonimo borrado por colision lo recrea y los conteos vuelven a counts.before
  ● TariffSynonymCleanupService.restaurar › si la restauracion no devuelve los conteos al estado anterior, la transaccion no se confirma
Test Suites: 1 failed, 1 total
Tests:       3 failed, 29 passed, 32 total
```

**Cayeron exactamente las tres pruebas nuevas y ninguna otra** — el mismo resultado literal que el
§12 del documento de implementación afirma, reproducido de forma independiente. El archivo se
restauró desde la copia previa y se verificó **idéntico por `md5sum`**
(`0eea8cba739962f4f2d12c6f905b1b57`), con la batería de nuevo en `32 passed, 32 total`. El código de
producción quedó como estaba.

Sobre el contenido de cada prueba:

- **T27** (`src/tariffs/tariff-synonym-cleanup.service.spec.ts:841`) monta el escenario con
  `sinonimosVivos: [sinonimoCreado]` — el `9001` **no está**, porque el `apply` lo borró por colisión —
  y afirma `recreatedSynonyms: 1`, `reassignedSynonyms: 0`, `restoredSynonyms: 1`, `counts` igual a
  `counts.before`, **y el `insert` exacto** con `id: '9001'`, `tariffId: ID_CANDIDATO`, `description`,
  `isActive` y `createdBy: 'usr_capturista'`. Es el fixture que a la primera vuelta le faltaba: el
  doble de `findOne` (`:272` y `:281-283`) devuelve `null` para la fila borrada, como lo haría
  PostgreSQL, que es justo lo que distingue *reasignar* de *recrear*.
- **T28** (`:872`) fuerza el descuadre con `sinonimosAntes: 499` frente a los 500 de `counts.before`,
  y afirma **dos cosas**: que se rechaza con `/restauracion/i` y que `estado.revirtio` es `true` —
  es decir, que la transacción **revirtió**, no sólo que hubo excepción. No es una prueba de "no
  truena".

**Observación (no es hallazgo).** En T27 la igualdad `counts === counts.before` la produce el doble de
`count`, no una base que cuente filas de verdad: en Nivel A con dobles no puede ser de otro modo, y la
§4 de `docs/verifications.md` ya declara que `ON DELETE CASCADE`, `SET NULL`, `FOR UPDATE` y el
`ROLLBACK` real son Nivel B (B-C4). Lo que T27 sí demuestra —y es lo sustantivo— es que se **recrea**
la fila, con qué valores, y que el contador ya no miente.

### H2 — **CORREGIDO**. Nivel B con responsable, y sin un solo caso simulado

`progress/impl_limpiar_aranceles_que_son_sinonimos.md` §9 nombra a **Kevin
(`kevinmm@kata-software.com`)** como responsable de **B-C1 … B-C8**, en una tabla que declara para
cada caso **qué prueba**, **qué comando** y **contra qué base**: B-C3, B-C4 y B-C5 contra el
PostgreSQL 17 desechable de `compose.yaml` (`pnpm run test:e2e:docker`); B-C1, B-C2, B-C6, B-C7 y
B-C8 contra la base real, con el `pg_dump` verificado de la precondición 1. Resultado: **Pendiente**,
los ocho. Eso satisface `CHECKPOINTS.MD:40` (*"se ejecutó **o quedó asignado a una persona**"*), que
es exactamente la mitad que faltaba. La pregunta P3 del diseño queda cerrada con la asignación; P9
sigue abierta y bloquea B-C1 y B-C8, y así está escrito.

**Verificado que ningún caso está simulado ni disfrazado de Nivel A** (era motivo de rechazo
inmediato):

- `test/app.e2e-spec.ts:37-38` — `hayBase` exige `DB_HOST`, `DB_NAME` y `AUTH_SECRET`, y
  `describeSiHayBase` es `describe.skip` cuando faltan. Sin credenciales la suite **se omite sola**;
  no hay camino en el que "pase" sin base.
- `test/app.e2e-spec.ts:425` — el bloque `B-C1, B-C3 y B-C4 - limpieza de aranceles que son
  sinonimos` siembra y verifica con **SQL directo** (`dataSource.query`, `:450`, `:466`, `:470`) y
  limpia acotado por prefijo. No hay `jest.mock` en el archivo.
- La batería de Nivel A del servicio usa dobles **declarados como tales** y nunca se presenta como
  prueba contra PostgreSQL: el propio §4 de `docs/verifications.md` enumera las ramas que el Nivel A
  no alcanza y las manda a B-C1…B-C8.

### H3 — **CORREGIDO**

`src/tariffs/tariff-synonym-cleanup.service.ts:739-748`: `problemasDelRenglon` agrega la guarda
`else if (candidatos.has(item.targetTariffId))`, que empuja el motivo a la lista de problemas y sale
por el `BadRequestException` de `bloquearYRevalidar` (`:568`) — **400 de negocio con su motivo**, en
el mismo mensaje que el resto de la revalidación, y con sólo ids, sin descripciones del catálogo. El
conjunto `candidatos` se arma en `:560` con los `tariffId` de todos los renglones.

**T29** (`src/tariffs/tariff-synonym-cleanup.service.spec.ts:668`) monta la cadena real de tres
niveles (el `8411` es destino del primer renglón **y** candidato del segundo), afirma el mensaje
(`/candidato de este mismo lote/`) y —lo importante— que `aranceles.delete` **no** se llamó: no se
borra nada antes de rechazar. Cayó bajo mutación, así que no pasa por casualidad.

### H4 — **CORREGIDO**

`progress/current.md` describe la feature activa `#2 limpiar_aranceles_que_son_sinonimos` en
`in_review`, con fase *"revisión (vuelta de correcciones)"*, el `needs_design` con sus disparadores,
el `red_modo` y el plan de la pasada punto por punto. Coincide con lo que reporta el CHECK 3.

### H5 — **CORREGIDO**

`progress/impl_limpiar_aranceles_que_son_sinonimos.md:208` es `### 3.3` (comprobación por mutación) y
`:225` es `### 3.4` (el gate en fase `red`). No quedan dos secciones con el mismo número; los
encabezados del documento se listaron completos y no hay otra repetición.

## 10. La revisión completa de siempre

| Punto | Resultado |
|---|---|
| **CHECK 3c — trazabilidad**, verificada por script sobre el disco | **29/29.** 26 entradas de Nivel A: el texto de cada `it()` existe **literal** en el archivo declarado — 0 sin coincidencia. 3 entradas de Nivel B en `test/app.e2e-spec.ts` con su nota. Los 3 criterios de `acceptance` tienen contrato. **Ningún criterio en `pendiente`**: lo que dice *Pendiente* es el **resultado** de los casos de Nivel B, que es lo que corresponde |
| **CHECK 3d — evidencia RED** | Sigue **literal y creíble** (§3.1 y §3.2): `FAIL`, `Cannot find module './entities/synonym-cleanup-batch.entity'`, los fallos de `@Roles` en el controlador, `error TS2307`/`TS2339`. `red_modo: nuevo` correcto. La mutación del §3.3 (283/283, `2 failed, 27 passed, 29 total`) y la del §12 (`3 failed, 29 passed, 32 total` → 286/286) son **aritméticamente consistentes** entre sí: la batería del servicio pasó de 29 a 32 pruebas y el total del repo de 283 a 286, +3 en los dos lados. La del §12 la **reproduje yo mismo**, literal |
| **Tests que prueban resultado** | Sí. Las tres nuevas afirman el `insert` exacto, los contadores por separado, el `revirtio` de la transacción y el `delete` **no** llamado. Ninguna se limita a "no truena" |
| **Sin `any`, sin `eslint-disable` nuevos, mocks tipados** | Correcto. `grep` sobre `src/` y `test/`: **cero** `eslint-disable`, `@ts-ignore`, `@ts-expect-error` o `as any` en los archivos de esta feature. Los `as unknown as` que existen están en otros specs y son previos; en el spec del servicio las conversiones pasan por `comoDependencia<T>()`. Lint del gate: 0 errores, 0 advertencias en 72 archivos |
| **Acoplamientos de `synonyms`** | Intactos. Los sinónimos propios se **reasignan antes** del `DELETE` (`:447` frente al `delete` de `:478`), y la colisión con `uq_synonyms_tariff_desc` se comprueba **antes** con `repoSyn.exists(...)` (`:440` y `:452`) en vez de atrapar un 23505 que abortaría la transacción entera. El comentario del código lo argumenta y T25/T26 lo fijan por `invocationCallOrder` |
| **`@Roles(UserRole.Admin)`** | En los tres endpoints de la feature (`src/tariffs/tariffs.controller.ts:203`, `:224`, `:247`), incluido el informe, que es lectura. Las tres rutas siguen declaradas **antes** de `@Get(':id')` (`:267`) |
| **El DTO enumera lo que sale** | Sí. El resultado de la restauración devuelve ids de lote y conteos; el `snapshot` con `createdBy` vive en la columna `jsonb` y **no** aparece en ninguna respuesta. `aCandidato()` sigue dejando fuera `created_by`, con su prueba |
| **Datos sensibles** | Ninguno. Sin hashes, secretos ni cadenas de conexión en código, respuestas, bitácora, documentación ni pruebas. El nuevo `log` de `restaurar()` (`:270-276`) registra id de lote y conteos —recreados y reasignados— y **ninguna descripción ni respaldo**. Los `createdBy` de los fixtures son ficticios (`usr_capturista`) |
| **Desviaciones declaradas** | Las tres nuevas están en el §7 con su motivo: la recreación del sinónimo borrado, el invariante de la restauración y la guarda de H3. Ninguna desviación silenciosa; ninguna toca rutas, columnas ni DDL |

## 11. Hallazgo nuevo (menor, no bloqueante)

### H6 — La tabla de desviaciones del §7 quedó partida en dos

`progress/impl_limpiar_aranceles_que_son_sinonimos.md:313` es una **línea en blanco** entre la
tercera fila de la tabla de desviaciones y las tres filas nuevas de esta pasada (`:314-316`). En
Markdown eso cierra la tabla: las tres desviaciones nuevas quedan fuera de ella y, sin renglón de
encabezado ni separador, **no se renderizan como tabla** sino como texto con barras.

El contenido está completo y se lee bien en crudo —por eso es menor y no bloquea—, pero justo son las
tres desviaciones que documentan la corrección de H1 y H3: conviene que se vean. Se arregla borrando
la línea en blanco de `:313`.

### Observación de redacción (ni siquiera hallazgo)

El §11 del documento de implementación (*"Estado final: `in_review`, y por qué no `done`"*) sigue
argumentando que el gate de dos niveles no está cumplido **porque el Nivel B no se ejecutó**. Con la
asignación a Kevin del §9, la puerta de `CHECKPOINTS.MD:40` **sí** queda cumplida por su segunda vía.
El §11 quedó de la vuelta anterior y no se actualizó; no cambia ningún hecho verificable ni el
veredicto, pero conviene alinearlo al cerrar.

## 12. Veredicto de la segunda vuelta

# APROBADO

**Motivo.** Las dos puertas que motivaron el rechazo están cerradas, y cerradas de verdad:

1. **H1** — la restauración recrea desde el `snapshot` la fila borrada por colisión, con su id, su
   descripción, su `is_active` y su `created_by` originales; el invariante contra `counts.before` se
   afirma **dentro** de la transacción y **lanza**, así que un descuadre impide el `COMMIT`; y el DTO
   separa recreados de reasignados, de modo que ya no hay conteo optimista. El escenario de colisión
   al reinsertar **no puede ocurrir** por el FK, y lo verifiqué contra el DDL, no contra el comentario.
   Las pruebas T27 y T28 ejercitan el camino del sinónimo borrado y **caen** si se revierte la
   corrección: lo comprobé rompiendo el código yo mismo y reproduciendo `3 failed, 29 passed, 32
   total`, con el archivo restaurado idéntico por `md5sum`.
2. **H2** — el Nivel B queda asignado a **Kevin (`kevinmm@kata-software.com`)** para B-C1 … B-C8, con
   qué caso, qué comando y contra qué base. **Ningún caso simulado con un mock ni disfrazado de Nivel
   A:** la suite e2e se omite sola sin `DB_HOST` / `DB_NAME` / `AUTH_SECRET` y siembra con SQL real.

H3, H4 y H5 también quedaron corregidos y verificados. El Nivel A está en `[OK]` con 286/286, lint y
typecheck limpios, baseline 0 == 0 y cobertura sobre un piso que coincide en los dos lugares, con el
trinquete correctamente **no** subido (holgura < 5 puntos en las cuatro métricas).

Queda **H6**, menor y de redacción, más la observación sobre el §11: se corrigen en la pasada de
cierre y **no condicionan la aprobación**.

`feature_list.json`: la feature #2 pasa a **`status: "done"`**.

**Lo que falta para el cierre (trabajo del `leader`, no de esta revisión):** mover el resumen a
`progress/history.md`, dejar `progress/current.md` en su plantilla y correr el gate una vez más en
`[OK]` — `CHECKPOINTS.MD:122`. Y, ya con base disponible, que **Kevin** ejecute B-C1 … B-C8 y anote
cada resultado en la §9; hasta entonces el comportamiento contra PostgreSQL real sigue **declarado,
no probado**.
