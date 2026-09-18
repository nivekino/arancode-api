# Diseño — feature #2 `limpiar_aranceles_que_son_sinonimos`

> **Rol:** `planner` (Opus). Este documento **no arranca la implementación**.
> **Estado de la feature:** `pending`. **Esperando "go" del usuario para pasar a la fase RED del
> implementer.**
> Este documento no cambia `feature_list.json` ni toca `src/`, `test/` ni `sql/`.

---

## 0. Advertencia de entorno — léela antes que nada

En esta máquina **no se puede ver ni mover una sola de las 158 filas**, y el diseño está construido
alrededor de ese hecho:

| Hecho verificado en el repositorio | Consecuencia para esta feature |
|---|---|
| No existe `.env` (`.gitignore`: `.env`, `.env.*`, sólo se versiona `.env.example`) | No hay credenciales de base; `test:e2e` se **omite solo** (`describe('Nivel B omitido')` en `test/app.e2e-spec.ts`) |
| No existe `sql/salida/003-datos.sql` (`.gitignore`: `/sql/salida`, "traen los correos y los hashes reales de las personas") | Los datos reales **no están versionados por diseño**. No se pueden sembrar aquí |
| No hay una base de arancode levantada en esta máquina | Ni el informe ni la migración pueden ejecutarse aquí |

Por lo tanto el trabajo se parte en dos, y la partición es explícita en la §5:

- **(a) Nivel A — se construye y se prueba aquí.** Todo el código del informe y de la migración, con
  los datos de prueba que **siembra la propia suite de Jest** con mocks tipados. Cubre la lógica de
  clasificación, la transacción, el respaldo, la restauración, los conteos, las guardas de criterio
  vacío, la autorización y el orden de rutas.
- **(b) Nivel B — obligatorio, y aquí queda DECLARADO COMO PENDIENTE.** Todo lo que exige PostgreSQL
  real: las 158 filas, el tamaño de cada cubo de clasificación, la tasa de acierto de la regla
  propuesta, el DDL aplicado, el comportamiento real de `ON DELETE CASCADE` / `SET NULL`, los índices
  GIN y el respaldo restaurado.

> ⚠️ **Nunca se apunta esta operación —ni el Nivel B, ni el informe, ni la aplicación— a la base con
> los datos reales sin un respaldo previo VERIFICADO** (verificado = restaurado en una base de
> descarte y con sus conteos cuadrados; ver §4.6). Los datos son sensibles: `docs/verifications.md` §1
> ya lo dice para la suite e2e y aquí aplica con más razón, porque esta operación **borra filas**.

---

## 1. Encabezado y alcance

**Feature:** `#2 limpiar_aranceles_que_son_sinonimos` — *"Separar los 158 aranceles que en realidad
son textos de sinónimo"*.

**`needs_design: true`**, motivo registrado en `feature_list.json`: **D4** (mueve filas entre dos
tablas del esquema), **D10** (operación de varios pasos que debe ser atómica), **D11** (el criterio
para decidir cuál es el arancel real es una decisión de negocio, no una regla inferible del dato).

### 1.1 El problema, con su fuente de verdad

El comentario de cabecera de `src/tariffs/tariff-code.ts` —**única fuente de verdad de las reglas del
código arancelario**— lo deja escrito: de las **11,207** relaciones padre-hijo reales, **11,048 se
deducen exactamente del código del hijo**; las **158 restantes** son *"datos capturados de forma
irregular, no un error del cálculo"*. Esas 158 son relaciones **nivel 5 → nivel 5**, y un arancel no
puede ser padre de otro de su mismo nivel.

**Hallazgo estructural que sostiene todo el diseño (verificado leyendo el código, no supuesto):**
`codigosAncestros(code, nivel)` **nunca** devuelve un candidato del mismo nivel — el bucle corta con
`if (nivelAncestro >= nivel) break;`. Como `TariffsService.buscarPadre` y
`TariffImportService.resolverPadre` son los **únicos** caminos que asignan `parent_id`, y
`adoptarHuerfanos` filtra con `level > :level` (estrictamente mayor), **la API de hoy no puede crear
una relación n5 → n5**. Tampoco `crearArancelSchema` ni `actualizarArancelSchema` aceptan `parentId`
del cliente. Conclusión: **las 158 son herencia de la carga de datos original (feature #1) y el
conjunto es cerrado**: no crece mientras nadie escriba `parent_id` a mano.

Eso tiene una consecuencia práctica muy concreta: **esta feature es una limpieza de una sola vez, no
un proceso recurrente**, y puede diseñarse como una operación de administración con aprobación
humana en vez de como un job automático.

### 1.2 Qué SÍ toca

| Archivo | Qué |
|---|---|
| `src/tariffs/tariff-synonym-cleanup.service.ts` | **Nuevo.** El informe (lectura pura), la aplicación transaccional y la restauración |
| `src/tariffs/dto/tariff-cleanup.dto.ts` | **Nuevo.** Contratos zod de entrada y salida de los tres endpoints |
| `src/tariffs/tariffs.controller.ts` | Tres endpoints nuevos, **declarados antes de `@Get(':id')` y de `@Post(':id/synonyms')`** (§6.9) |
| `src/tariffs/tariffs.module.ts` | Registrar el proveedor nuevo |
| `src/tariffs/entities/synonym-cleanup-batch.entity.ts` y `synonym-cleanup-item.entity.ts` | **Nuevas.** El respaldo |
| `sql/001-esquema.sql` | **Dos tablas nuevas** para el respaldo (§4.6). Se aplica con `pnpm run db:cargar -- --solo-esquema` |
| `src/app.module.ts` | Registrar las dos entidades nuevas en `entities` si la lista es explícita (**confirmar al implementar**) |
| `src/tariffs/tariff-synonym-cleanup.service.spec.ts`, `src/tariffs/tariffs.controller.spec.ts`, `test/app.e2e-spec.ts` | La batería de la §5 |

### 1.3 Qué NO entra (alcance cerrado)

1. **No se decide automáticamente cuál es el arancel real.** Ver §3. La decisión es una **entrada**
   de la operación, no una salida del algoritmo.
2. **No se ejecuta nada contra la base real en este ciclo.** Ni el informe. Eso es Nivel B y va con
   respaldo verificado y una persona al frente.
3. **No se tocan las otras 11,048 relaciones padre-hijo.** Son correctas por construcción.
4. **No se toca `arancode_normalizar()`**, ni `normalizarTermino()`, ni `sql/002-indices-busqueda.sql`,
   ni la búsqueda. Por eso **no hay que reconstruir los índices GIN** (§6.2).
5. **No se limpian sinónimos duplicados del catálogo en general**, sólo las colisiones que produzca
   esta migración.
6. **No se corrige la feature #3** (`corregir_arancel_sin_codigo`, hoy `blocked`), aunque algún
   candidato pueda parecerse. Si el informe la destraba, se reporta y se atiende aparte.
7. **No se toca el front** (repositorio hermano). Se declara el impacto en §6.10.
8. **No se emite el informe en Excel.** Sale en JSON. La variante Excel está en §7 como alternativa
   descartada por alcance.
9. **No se toca `src/auth/**`**, ni las columnas camelCase de `auth_*`, ni bcrypt, ni
   `disableSignUp`. Acoplamientos 1, 3, 4, 16 y 20: **no aplican**, y se dice para que el reviewer no
   los busque.

---

## 2. El criterio 1 primero y por separado: el informe

> **Decisión de diseño número uno: el informe es un entregable propio y es lo único que se ejecuta
> sin riesgo.** Se diseña, se implementa, se prueba y se ejecuta **antes** de que exista siquiera la
> posibilidad de mover una fila. Si el ciclo se detuviera aquí, el criterio 1 estaría cumplido y la
> feature habría entregado valor: una persona tendría por fin la lista de los 158 en la mano.

### 2.1 Contrato del informe

| | |
|---|---|
| **Ruta** | `GET /api/tariffs/synonym-candidates` — **PENDIENTE de confirmar el nombre** |
| **Verbo** | `GET`. Es una lectura pura: no abre transacción, no escribe, no registra en la bitácora de búsquedas |
| **Guard** | Hereda `@UseGuards(SessionGuard, RolesGuard)` del controlador + **`@Roles(UserRole.Admin)`** |
| **Entrada** | `informeCandidatosSchema`: `take` (1..500, default 200), `skip` (≥0, default 0), `bucket` (`'A'|'B'|'C'|'D'`, opcional) |
| **Salida** | `informeCandidatosSchema` de salida (abajo), envuelto por el `ResponseInterceptor` global |
| **Códigos** | 200 · 401 sin sesión · 403 sin rol de administrador |
| **Swagger** | `esquemaSwaggerSalida(...)`. **Sin `@ApiBearerAuth`** (la autenticación es por cookie) |

Por qué exige administrador aunque sea una lectura: el precedente de la casa ya tomó esta decisión
para una lectura equivalente — `GET /tariffs/export` lleva `@Roles(UserRole.Admin)` con su motivo
escrito en el controlador. Un informe que enumera irregularidades del catálogo es material de
administración, y quien lo lee es quien va a firmar la aplicación.

### 2.2 Qué lleva cada renglón

Los tres campos que pide el criterio (**padre, código y descripción**) y, además, lo que una persona
necesita para poder decidir sin abrir `psql`:

| Llave del DTO | Origen | Para qué |
|---|---|---|
| `id`, `code`, `description` | `tariffs` (el candidato) | Lo que pide el criterio |
| `dai`, `externalReference`, `isActive`, `createdAt` | `tariffs` | **Evidencia en contra:** un texto de sinónimo no tiene tasa arancelaria ni referencia externa |
| `parentId`, `parentCode`, `parentDescription` | `tariffs` (el padre) | Lo que pide el criterio, y lo que permite comparar las dos descripciones lado a lado |
| `ownSynonymCount` | `COUNT` sobre `synonyms` | ¿El "sinónimo" tiene sinónimos colgando? (§4.4) |
| `ownChildrenCount` | `COUNT` sobre `tariffs` | ¿Es padre de alguien? (§4.5) |
| `duplicateOnParent` | `EXISTS` sobre `synonyms` con **igualdad exacta** de `description` | Anticipa la colisión con `uq_synonyms_tariff_desc` (§6.4) |
| `codeExtendsParent` | `replace(code,'.','') LIKE replace(parentCode,'.','')||'%'` | Señal de que el hijo podría ser un arancel legítimo mal colgado |
| `suggestedTargetId` | `parentId` | **Sugerencia, no decisión.** Ver §3 |
| `bucket` | Calculado, §3.2 | Clasificación para que la revisión humana se pueda repartir |

La consulta es un `SELECT` con `JOIN` sobre `idx_tariffs_parent`, filtrada por `h.level = 5 AND
p.level = 5`. Se pagina con `take`/`skip` espejando `listarArancelesSchema` (mismo tope de 500) — no
por volumen, sino porque toda lectura de este repositorio se pagina y porque un informe de 158
renglones se revisa por partes.

La respuesta trae además un **resumen** que es la mitad importante del entregable:

```
{ total, porCubo: { A, B, C, D }, conSinonimosPropios, conHijosPropios, conDaiCapturado, conColision }
```

Ese resumen **es** la respuesta a "¿cuántos casos requieren decisión humana caso por caso?" medida
contra los datos reales (§3.3).

### 2.3 Garantía de que el informe no modifica nada

Tres cosas, y las tres son verificables:

1. El método `informe()` **no llama a `dataSource.transaction`** y **no usa `save`, `update` ni
   `delete`**. Lo fija un test de Nivel A que afirma que esos mocks no se invocaron.
2. El endpoint es `GET`. No hay `@Roles` de escritura que confundir ni cuerpo que validar.
3. A diferencia de `TariffsService.buscar`, el informe **no escribe en la bitácora de búsquedas**:
   no es una búsqueda de usuario y ensuciaría la consulta `sinResultados` de `SearchesService`, que
   es la que dice qué sinónimos faltan.

---

## 3. D11 — cuál es el arancel real es una decisión de NEGOCIO

> **No se inventa una heurística y se presenta como verdad.** Lo que sigue es una **propuesta a
> confirmar por una persona**, con lo que cubre, lo que no cubre y lo que honestamente no se puede
> saber desde esta máquina.

### 3.1 La regla candidata

**Propuesta:** *"para cada candidato, el arancel real es su padre actual (`parent_id`)"*.

**Lo que la sostiene:** el padre existe, es de nivel 5, y el hijo fue capturado colgando de él — es
decir, alguien en su momento estableció esa relación a propósito. Si el hijo es un texto de sinónimo,
el arancel al que pertenece ese término es, con toda probabilidad, aquel bajo el cual se capturó.

**Lo que NO la sostiene, y hay que decirlo:** la relación n5 → n5 prueba que **una de las dos filas
está mal**, no **cuál**. Es perfectamente posible que el texto de sinónimo sea el **padre** y el hijo
sea el arancel legítimo. Por eso el informe muestra las dos descripciones y los dos códigos lado a
lado: esa comparación es exactamente el trabajo que ninguna regla puede hacer.

**Tasa de acierto estimada: NO SE ESTIMA EN ESTE DOCUMENTO.** No hay base, no hay datos versionados y
no hay forma honesta de calcularla aquí. Inventar un porcentaje sería presentar una heurística como
verdad, que es justo lo que D11 prohíbe. **La tasa se mide con el informe**, y su cota superior es
`|cubo A| / 158`; queda como entregable del Nivel B (§8.2, caso **B-C1**).

### 3.2 Cómo se aplica la regla: como sugerencia, nunca como automatismo

**La decisión de negocio es una ENTRADA de la operación, no una salida del algoritmo.** El endpoint
que aplica **no recalcula nada**: recibe la lista aprobada.

```
POST /api/tariffs/synonym-candidates/apply
{ "items": [ { "tariffId": "8412", "targetTariffId": "8411" }, ... ], "dryRun": false }
```

El servicio **rechaza** (400) cualquier renglón que, al momento de aplicar y dentro de la
transacción, no siga siendo un candidato legítimo: que el arancel exista, que sea nivel 5, que su
padre sea nivel 5, y que `targetTariffId` exista y sea nivel 5. Es decir: la persona decide **cuál**,
el código verifica **que siga siendo verdad**. Ninguno de los dos hace el trabajo del otro.

`suggestedTargetId` viaja en el informe con el valor de `parentId` y **está etiquetado como
sugerencia** en la documentación de Swagger. Si la persona acepta la sugerencia de un renglón, lo
copia al cuerpo; si no, pone otro `targetTariffId` o deja el renglón fuera del lote.

Los cuatro **cubos** del informe existen para repartir esa revisión:

| Cubo | Condición | Qué significa |
|---|---|---|
| **A** — *mecánico* | `ownChildren = 0` **y** `ownSynonyms = 0` **y** `dai IS NULL` **y** `externalReference IS NULL` **y** `duplicateOnParent = false` | La regla se aplica sin efectos colaterales. Sigue necesitando la firma de la persona sobre el informe, pero no una decisión individual |
| **B** — *arrastra estructura* | `ownChildren > 0` **o** `ownSynonyms > 0` | La regla se aplica, **pero con un efecto colateral definido**: reasignar hijos (§4.5) y reasignar sinónimos (§4.4). Requiere reconocimiento explícito |
| **C** — *parece arancel legítimo* | `dai IS NOT NULL` **o** `externalReference IS NOT NULL` **o** `codeExtendsParent = true` | **Decisión individual obligatoria.** Con DAI capturado probablemente NO es un sinónimo: el arreglo correcto puede ser recolgarlo de un ancestro real, no convertirlo en sinónimo |
| **D** — *colisión de término* | `duplicateOnParent = true` | El término ya existe en el destino. Se borra el arancel **sin** insertar sinónimo, y se reporta como `omitidoPorDuplicado`. Decisión individual: confirmar que es el mismo término y no un homónimo |

Los cubos **B**, **C** y **D** no son excluyentes; un renglón cae en el más restrictivo (C > D > B > A).

### 3.3 Cuántos casos requieren decisión humana — la respuesta explícita

- **Los 158 requieren la firma de una persona sobre el informe.** No hay un camino en este diseño en
  el que una fila se borre sin que alguien la haya puesto en la lista aprobada. Esto es por
  construcción, no por prudencia.
- **Los que requieren decisión INDIVIDUAL, caso por caso, son los de los cubos B, C y D.** Su número
  es `|B| + |C| + |D|`, está **entre 0 y 158**, y **sólo se puede medir ejecutando el informe contra
  la base real**. Este documento **no lo inventa**. Es el entregable **B-C1** del Nivel B.
- Lo único que sí se puede afirmar hoy sin datos: **`|A| + |B| + |C| + |D| = 158`**, porque los cubos
  son una partición del mismo conjunto, y ese conjunto está cerrado (§1.1).

---

## 4. Desglose exacto del cambio

### 4.1 Precedente de la casa a ESPEJAR (no inventar)

| Qué | Precedente a espejar, citado por nombre |
|---|---|
| Servicio de operación pesada con su propio archivo y sus propias pruebas | `TariffExportService` (`src/tariffs/tariff-export.service.ts` + `tariff-export.spec.ts`) |
| Fase de resolución antes de la fase que actúa | `TariffExportService.prepararAlcance` → `escribir`. Aquí: `informe()` → `aplicar()` |
| Operación de varios pasos dentro de `dataSource.transaction(async (manager) => …)` | `TariffsService.actualizar` y `TariffsService.eliminar` |
| Sincronizar sinónimos con guarda de lista no vacía antes de un `delete` | `TariffsService.sincronizarSinonimos` (el `if (aBorrar.length > 0)`) |
| Comprobar el duplicado **antes** de insertar, para no abortar la transacción con un 23505 | `TariffImportService.importarSinonimos` (el `repoSyn.exists({ where: { tariffId, description } })`) |
| Resolver un arancel destino por su cadena de ancestros | `TariffImportService.buscarArancelParaSinonimo` / `resolverPadre` |
| Contar **antes** de borrar, porque después ya no hay a quién contar | `TariffsService.eliminar` (`deletedSynonyms`, `orphanedChildren`) |
| Mocks encadenables tipados, sin `any` | `crearQueryBuilder()` de `tariffs.service.spec.ts` |
| Comprobar autorización y orden de rutas leyendo metadatos, sin levantar la app | `tariffs.controller.spec.ts`, prueba *"las rutas de importacion se declaran antes de la ruta por id"* |

### 4.2 Firmas nuevas

```ts
// src/tariffs/tariff-synonym-cleanup.service.ts
@Injectable()
export class TariffSynonymCleanupService {
  /** Lectura pura. No abre transaccion y no escribe. Criterio 1. */
  informe(consulta: InformeCandidatosDto): Promise<InformeCandidatosSalidaDto>;

  /** Transaccional. Recibe la lista APROBADA; no decide nada por su cuenta. Criterios 2 y 3. */
  aplicar(dto: AplicarLimpiezaDto, usuarioId: string | null): Promise<ResultadoLimpiezaDto>;

  /** Deshace un lote completo desde su respaldo. Criterio 2. */
  restaurar(batchId: string): Promise<ResultadoRestauracionDto>;
}
```

### 4.3 La secuencia de `aplicar()`, paso por paso

Todo dentro de **una sola** `dataSource.transaction`. El orden **no es intercambiable**:

1. **Rechazo temprano de lista vacía.** `items.length === 0` → `BadRequestException` **antes** de
   tocar TypeORM. Es la guarda del acoplamiento 13 convertida en un 400 con mensaje de negocio en vez
   de un 500 (§6.3).
2. **Bloqueo y revalidación.** `SELECT … WHERE id IN (:...ids) FOR UPDATE` sobre los candidatos y sus
   destinos. Se revalida dentro de la transacción: existe, `level = 5`, su padre es `level = 5`, el
   destino existe, es `level = 5` y **no es el propio candidato**. Cualquier renglón que falle →
   `BadRequestException` con su id y su motivo, y **la transacción entera no se aplica**. Un lote es
   todo o nada: aplicar "los buenos" y reportar "los malos" deja a la persona sin saber qué quedó.
3. **Conteos ANTES** (§4.7): total de `tariffs`, total de `synonyms`, y por candidato sus sinónimos y
   sus hijos. Se guardan en el respaldo y se usan para la aserción del paso 8.
4. **Respaldo** (§4.6): se escriben el lote y un renglón por candidato, con el estado **anterior**
   completo. Se escribe **antes** de modificar nada.
5. **Hijos propios** (§4.5): `UPDATE tariffs SET parent_id = <destino> WHERE parent_id = <candidato>`.
   Se hace **antes** del borrado: si se dejara al `ON DELETE SET NULL` del esquema, los hijos
   quedarían huérfanos en silencio.
6. **Sinónimos propios** (§4.4): se reasignan al destino, deduplicando contra los que ya tiene.
   También **antes** del borrado: `fk_synonyms_tariff` es **`ON DELETE CASCADE`** y el borrado se los
   llevaría.
7. **El propio término** (§4.4): la `description` del candidato se inserta como sinónimo del destino,
   salvo que ya exista (cubo D → `omitidoPorDuplicado`, que se cuenta y se reporta).
8. **Borrado, con criterio explícito y no vacío:** `repoTariff.delete({ id: In(idsAprobados) })`, con
   `idsAprobados.length > 0` ya comprobado. Se afirma que `affected === items.length`; si no cuadra,
   se lanza y la transacción revierte.
9. **Conteos DESPUÉS y aserción de invariantes** (§4.7), todavía **dentro** de la transacción. Si un
   invariante no se cumple, se lanza: el `COMMIT` no ocurre.
10. **`dryRun`.** Con `dryRun: true` se ejecutan los pasos 1 a 9 y se lanza una excepción interna de
    reversión al final, de modo que la transacción **revierte a propósito** y la respuesta trae los
    conteos que *habría* dejado. Es el ensayo general sobre la base real sin escribir en ella. **Es
    el modo con el que se corre la primera vez, siempre.**

### 4.4 ¿Los 158 tienen sinónimos propios colgando? A dónde van

**No se sabe cuántos desde aquí — lo mide `ownSynonymCount` del informe** (Nivel B, caso **B-C2**).
Lo que sí está resuelto es **qué hacer si los hay**, y no resolverlo sería el defecto más caro de
esta feature: `fk_synonyms_tariff` es `ON DELETE CASCADE` (verificado en `sql/001-esquema.sql`, tabla
`synonyms`), así que **borrar el arancel candidato borraría sus sinónimos en silencio** y el criterio
3 quedaría roto sin que nada fallara. El análisis completo de las dos restricciones de `synonyms`
—incluida la columna, que se llama **`description`** y no `text`— está en **§6.4**.

**Destino: los sinónimos propios del candidato pasan al arancel destino**, el mismo al que va el
candidato. Es la única respuesta coherente: si "Café molido" era un sinónimo capturado como arancel y
tenía colgando "Café en polvo", los dos términos apuntan al mismo arancel real.

La reasignación es `UPDATE synonyms SET tariff_id = <destino> WHERE tariff_id = <candidato>`, con dos
cuidados:

- **Colisión con `uq_synonyms_tariff_desc` (`UNIQUE (tariff_id, description)`).** Se comprueba
  **antes** con un `exists` sobre `(destino, description)` —espejo exacto de
  `TariffImportService.importarSinonimos`— porque en PostgreSQL **un 23505 aborta la transacción
  completa**: no basta con atrapar el error. El que colisione **no se reasigna, se borra**, y se
  cuenta en `sinonimosOmitidosPorDuplicado`. No es pérdida de término (el término ya vive en el
  destino), pero **sí es pérdida de una fila**, así que va en el respaldo y en el reporte, nunca en
  silencio.
- **La comparación es sobre la descripción CRUDA, con igualdad exacta.** `uq_synonyms_tariff_desc`
  está declarada sobre la columna `description` tal cual, **no** sobre `arancode_normalizar(...)`.
  Deduplicar con `normalizarTermino()` borraría términos que la base considera distintos — ver §6.2.

### 4.5 ¿Y si el candidato tiene hijos propios?

Mismo razonamiento, distinto mecanismo: `fk_tariffs_parent` es **`ON DELETE SET NULL`**, así que un
borrado dejaría a esos hijos con `parent_id NULL` — visibles pero desgajados del árbol.

**Destino: los hijos se recuelgan del arancel destino**, en el paso 5, antes del borrado. Es correcto
y no rompe ninguna regla: `tariff-code.ts` documenta que *"el árbol del arancel tiene huecos"* y que
existen relaciones n1 → n5 (209 casos) y n2 → n5 (4,745) que **no son datos corruptos**. Un hijo
recolgado de un ancestro más lejano sigue siendo una relación legítima del árbol.

Su `parent_id` anterior queda en el respaldo, renglón por renglón, para que la restauración lo
devuelva exacto. Un candidato con hijos cae en el **cubo B**: la persona ve `ownChildrenCount` en el
informe antes de aprobarlo.

### 4.6 Respaldo y reversibilidad — criterio 2

#### Qué se guarda y dónde

**Dos tablas nuevas en `sql/001-esquema.sql`**, en la misma base y **escritas dentro de la misma
transacción** que el cambio. Ésa es la propiedad que ningún archivo en disco puede dar: o existen el
respaldo y el cambio, o no existe ninguno de los dos.

```sql
CREATE TABLE IF NOT EXISTS synonym_cleanup_batches (
  id          text        PRIMARY KEY,          -- lo genera la aplicacion
  applied_at  timestamptz NOT NULL DEFAULT now(),
  applied_by  text,
  restored_at timestamptz,                      -- no nulo = el lote ya se deshizo
  items       integer     NOT NULL DEFAULT 0,
  counts      jsonb       NOT NULL,             -- conteos ANTES y DESPUES (seccion 4.7)
  CONSTRAINT fk_cleanup_batch_author FOREIGN KEY (applied_by)
    REFERENCES auth_user (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS synonym_cleanup_items (
  id                 bigserial PRIMARY KEY,
  batch_id           text      NOT NULL,
  tariff_id          bigint    NOT NULL,   -- id ORIGINAL del arancel borrado
  target_tariff_id   bigint    NOT NULL,
  snapshot           jsonb     NOT NULL,   -- la fila completa + sus sinonimos + sus hijos con su parent_id previo
  created_synonym_id bigint,               -- el sinonimo insertado, o NULL si se omitio por duplicado
  CONSTRAINT fk_cleanup_item_batch FOREIGN KEY (batch_id)
    REFERENCES synonym_cleanup_batches (id) ON DELETE CASCADE,
  CONSTRAINT uq_cleanup_item UNIQUE (batch_id, tariff_id)
);

CREATE INDEX IF NOT EXISTS idx_cleanup_items_batch ON synonym_cleanup_items (batch_id);
```

**`tariff_id` va deliberadamente SIN llave foránea a `tariffs`.** La fila a la que apunta ya no
existe cuando el respaldo se lee — ése es el punto. Una FK aquí haría el diseño imposible, y escribir
el motivo al lado es obligatorio para que nadie la "arregle" después.

`snapshot` es `jsonb` y no columnas sueltas porque guarda tres formas distintas (la fila de
`tariffs`, la lista de sus sinónimos, la lista de sus hijos con su `parent_id` anterior) y porque un
respaldo debe poder sobrevivir a que `tariffs` gane una columna. **No contiene datos personales:**
son códigos y descripciones de arancel, más ids. `created_by` se guarda como id opaco.

#### Cómo llega el cambio de esquema a la base

`synchronize` está **apagado siempre** (acoplamiento 5). El DDL se edita en `sql/001-esquema.sql`,
con `CREATE TABLE IF NOT EXISTS` para que el archivo **siga siendo reejecutable**, y se aplica con:

```
pnpm run db:cargar -- --solo-esquema
```

**No obliga a reconstruir los índices GIN de trigramas** (§6.2). No toca ninguna columna `auth_*` ni
ningún nombre en camelCase (acoplamiento 1). Conviene además añadir los conteos de las dos tablas
nuevas al bloque de verificación de `scripts/db/cargar.mjs` — **opcional, a confirmar**.

#### Cómo se restaura

`POST /api/tariffs/synonym-candidates/rollback` con `{ batchId }` — **PENDIENTE de confirmar la
ruta**. En una sola transacción, y en orden inverso al de `aplicar()`:

1. Se toma el lote; si `restored_at` no es nulo → 409 (ya se deshizo).
2. Por cada renglón: se borra `created_synonym_id` **sólo si sigue existiendo y su `description`
   sigue siendo la del `snapshot`** (si alguien la editó después, se reporta y no se toca: destruir
   una edición posterior sería peor que dejar el sinónimo).
3. Se reinserta la fila de `tariffs` con su **`id` original** y todos sus valores del `snapshot`. El
   `bigserial` no estorba: el id ya estaba asignado y la secuencia sólo avanza, así que no hay
   colisión ni hace falta `setval`.
4. Se devuelven los sinónimos propios a `tariff_id = <candidato>` y los hijos a su `parent_id`
   anterior, ambos desde el `snapshot`.
5. Los sinónimos que se habían omitido por duplicado **no se recrean**: nunca dejaron de existir en
   el destino. El reporte de restauración lo dice explícitamente.
6. Se marca `restored_at` y se devuelven los conteos, que deben volver a ser **exactamente** los de
   `counts.antes`.

#### El respaldo de afuera, que no es opcional

El respaldo en tabla da reversibilidad **a nivel de fila**. Para el nivel catástrofe, la
**precondición de Nivel B** es un volcado físico previo:

```
pg_dump -t tariffs -t synonyms -t synonym_cleanup_batches -t synonym_cleanup_items -Fc -f respaldo.dump
```

**Verificado** significa: restaurado en una base de descarte y con `SELECT count(*)` de `tariffs` y
`synonyms` cuadrando contra la base de origen. Un volcado que nadie restauró no es un respaldo, es un
archivo. El archivo **no se versiona**: `.gitignore` ya niega `/sql/*.sql` por omisión y `/sql/salida`
completo, y este `.dump` **no se guarda dentro del repositorio**.

### 4.7 Criterio 3: cómo se comprueba ANTES y DESPUÉS, con conteos

**ANTES** (paso 3, dentro de la transacción; y también en el informe, para que la persona los vea):

| Conteo | Consulta |
|---|---|
| `tariffsAntes` | `SELECT count(*) FROM tariffs` |
| `synonymsAntes` | `SELECT count(*) FROM synonyms` |
| `relacionesN5N5Antes` | `… FROM tariffs h JOIN tariffs p ON p.id=h.parent_id WHERE h.level=5 AND p.level=5` — **debe ser 158** la primera vez |
| `sinonimosPropiosAntes[i]`, `hijosPropiosAntes[i]` | por candidato |
| `terminosDestinoAntes[i]` | `SELECT description FROM synonyms WHERE tariff_id = <destino>` (el conjunto, no sólo el número) |

**DESPUÉS** (paso 9, todavía dentro de la transacción; si algo no cuadra, se lanza y **no hay
`COMMIT`**):

| Invariante | Afirmación |
|---|---|
| **Ningún arancel legítimo se borra** | `tariffsDespues = tariffsAntes − items.length`, **y** los ids borrados ⊆ los ids aprobados, **y** `affected === items.length` |
| **Ningún arancel legítimo se borra (ii)** | Todos los borrados tenían `level = 5` y padre de `level = 5`, revalidado en el paso 2 **con bloqueo** |
| **Ningún sinónimo se pierde** | Para cada destino: `terminosDestinoDespues ⊇ terminosDestinoAntes ∪ terminosDelCandidato ∪ { description del candidato }`. **La afirmación es sobre el conjunto de TÉRMINOS, no sobre el número de filas** |
| **Contabilidad de filas** | `synonymsDespues = synonymsAntes + items.length + Σ sinonimosPropios − omitidosPorDuplicado`, con `omitidosPorDuplicado` reportado renglón por renglón |
| **Ningún hijo queda huérfano** | `count(*) FROM tariffs WHERE parent_id IS NULL` **no cambia** |
| **El problema se redujo en lo esperado** | `relacionesN5N5Despues = relacionesN5N5Antes − items.length` |
| **El respaldo existe** | `count(*) FROM synonym_cleanup_items WHERE batch_id = <lote>` = `items.length` |

Los conteos de antes y de después se guardan en `synonym_cleanup_batches.counts`, así que **el
informe de lo que pasó sobrevive al proceso** y una persona puede auditarlo días después. La
respuesta del endpoint los devuelve tal cual.

---

## 5. Batería de tests — el plan de trabajo

**`red_modo`: `nuevo`.** Todo el código de producción de esta feature no existe: la batería **falla en
disco** (los archivos `tariff-synonym-cleanup.service.ts` y `tariff-cleanup.dto.ts` ni siquiera
compilan por no existir), que es exactamente lo que el gate espera en `red` modo `nuevo` según
`docs/verifications.md` §1. **No es caracterización:** no hay comportamiento previo que fijar.

> Esta lista es lo que el usuario aprueba en la **puerta humana**, y se copia tal cual a
> `tdd_contract` en `feature_list.json`.

### 5.1 Criterio 1 — el informe (entregable independiente)

| # | `it()` — texto exacto | Archivo | Nivel |
|---|---|---|---|
| 1 | `el informe lista cada candidato con su padre, su codigo y su descripcion` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 2 | `el informe no escribe nada: no abre transaccion ni llama a save, update o delete` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 3 | `el informe clasifica en el cubo C al candidato que trae DAI capturado` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 4 | `el informe marca la colision cuando el destino ya tiene ese mismo termino` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 5 | `el informe sugiere el padre como arancel real sin decidir por el usuario` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 6 | `el informe exige rol de administrador` | `src/tariffs/tariffs.controller.spec.ts` | **A** |
| 7 | `las rutas de limpieza se declaran antes de la ruta por id` | `src/tariffs/tariffs.controller.spec.ts` | **A** |
| 8 | `B-C1: el informe contra la base real lista los 158 candidatos y reporta su clasificacion` | `test/app.e2e-spec.ts` | **B** |

### 5.2 Criterio 2 — transaccional y reversible

| # | `it()` — texto exacto | Archivo | Nivel |
|---|---|---|---|
| 9 | `la limpieza corre dentro de una sola transaccion` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 10 | `si un renglon del lote ya no es candidato, no se aplica ninguno` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 11 | `cada fila aplicada queda respaldada con su arancel, sus sinonimos y sus hijos antes de borrarse` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 12 | `con dryRun la transaccion revierte y devuelve los conteos que habria dejado` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 13 | `restaurar un lote reinserta el arancel con su id original y devuelve sus hijos a su padre anterior` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 14 | `restaurar un lote ya restaurado no vuelve a tocar la base` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 15 | `un lote vacio se rechaza con 400 antes de llegar al criterio de TypeORM` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 16 | `B-C3: aplicar y restaurar contra PostgreSQL real deja los conteos exactamente como estaban` | `test/app.e2e-spec.ts` | **B** |

### 5.3 Criterio 3 — ningún sinónimo se pierde, ningún arancel legítimo se borra

| # | `it()` — texto exacto | Archivo | Nivel |
|---|---|---|---|
| 17 | `los sinonimos propios del candidato se reasignan al arancel real antes de borrarlo` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 18 | `la descripcion del candidato queda como sinonimo del arancel real` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 19 | `un termino que ya existe en el destino se reporta como omitido por duplicado y no se pierde` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 20 | `los hijos propios del candidato se recuelgan del arancel real y ninguno queda huerfano` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 21 | `solo se borran los ids aprobados, con criterio explicito y no vacio` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 22 | `un arancel que no es relacion nivel 5 a nivel 5 se rechaza sin borrar nada` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 23 | `si el conteo posterior no cuadra, la transaccion no se confirma` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 24 | `B-C4: tras aplicar contra la base real, ningun sinonimo previo del destino desaparecio` | `test/app.e2e-spec.ts` | **B** |
| 25 | `el borrado del arancel ocurre despues de reasignar sus sinonimos, nunca antes` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |
| 26 | `un sinonimo propio que choca con uno del destino se omite, se reporta y no aborta el lote` | `src/tariffs/tariff-synonym-cleanup.service.spec.ts` | **A** |

Las pruebas **25** y **26** son las que fijan las dos restricciones de `synonyms` (§6.4): la **25**
afirma sobre el **orden de las llamadas** (`invocationCallOrder` del mock de reasignación menor que
el del mock de `delete`), que es la única forma de probar en Nivel A que el `ON DELETE CASCADE` no se
lleva nada; la **26** afirma que con una colisión el lote **sigue adelante** y la omisión queda
contada. La prueba **19** cubre la misma colisión para el término del propio candidato.

### 5.4 La partición (a) / (b), explícita

**(a) Se construye y se prueba AQUÍ — Nivel A, 23 pruebas (1-7, 9-15, 17-23, 25, 26).** Toda la lógica: la
consulta del informe (afirmando sobre las **llamadas** al constructor de consultas, como hace
`tariffs.service.spec.ts`, no sobre el SQL generado), la clasificación en cubos, el orden de los pasos
de `aplicar()`, el respaldo, la restauración, los invariantes de conteo, las guardas de criterio
vacío, la autorización y el orden de rutas. **Los datos de prueba los siembra la propia suite** con
mocks tipados `jest.Mocked<Pick<…>>`; no hace falta ninguna base.

**(b) Exige OBLIGATORIAMENTE la base real — Nivel B, 3 pruebas (8, 16, 24) más los casos manuales de
la §8.2.** Nada de esto se sustituye con un mock: un mock de la transacción prueba el mock
(`docs/verifications.md` §4 ya lo dice de las ramas de escritura de `tariffs.service.ts`). Lo que sólo
existe allá: las 158 filas, el tamaño de cada cubo, la tasa de acierto de la regla, el DDL aplicado,
`ON DELETE CASCADE` y `SET NULL` de verdad, el `FOR UPDATE`, el comportamiento de los índices GIN y
el respaldo restaurado.

**Las pruebas de Nivel B corren contra el PostgreSQL 17 desechable de `compose.yaml`
(`pnpm run test:e2e:docker`), que nace vacío y siembra sus propios datos con el prefijo
`e2e-arancode`. NUNCA contra la base con los datos reales.** La ejecución sobre los 158 reales es una
operación manual, con respaldo verificado, `dryRun` primero, y declarada en `progress/impl_<name>.md`.

---

## 6. Acoplamientos y riesgos

### 6.1 Acoplamiento 5 — `synchronize: false`, y cómo llega el esquema a producción

Esta feature **crea dos tablas**. El esquema lo define `sql/001-esquema.sql`, nunca las entidades. Se
aplica con `pnpm run db:cargar -- --solo-esquema`, el DDL va con `CREATE TABLE IF NOT EXISTS` para no
romper la reejecutabilidad del archivo, y **`synchronize` sigue apagado**. *Si se ignora:* TypeORM
"corregiría" las diferencias y **borraría** columnas que no reconoce, sobre la base con los 11,306
aranceles.

### 6.2 Acoplamiento 6 — la normalización vive en dos lados, y el `search_path` de `CREATE INDEX`

Dos consecuencias, las dos concretas:

- **No se toca `arancode_normalizar()` ni `normalizarTermino()`.** Por eso **NO hay que reconstruir
  los índices GIN de trigramas de `sql/002-indices-busqueda.sql`**: el índice guarda el *resultado* de
  la función, y la función no cambia. Los índices `idx_tariffs_desc_trgm`, `idx_synonyms_desc_trgm` e
  `idx_tariffs_code_trgm` se mantienen solos con el `DELETE` y los `INSERT` de esta migración, como
  cualquier índice. Lo único recomendable es un **`ANALYZE tariffs; ANALYZE synonyms;`** después del
  lote, por la lista pendiente de los GIN y por las estadísticas del planeador — higiene, no
  requisito.
- **Si alguien añadiera un índice sobre `arancode_normalizar(...)` para las tablas nuevas** (no hace
  falta, y este diseño no lo pide), tendría que calificar **`public.unaccent`**: `CREATE INDEX` evalúa
  la expresión con el `search_path` reducido a `pg_catalog` y falla con *"text search dictionary
  unaccent does not exist … during inlining"*, pese a funcionar en cualquier sesión normal. Está
  medido en `docs/verifications.md` §5.
- **La deduplicación de sinónimos NO usa `normalizarTermino()`.** `uq_synonyms_tariff_desc` está
  declarada sobre `description` **cruda**. Deduplicar con la versión normalizada descartaría términos
  que la base considera distintos — *"PIÑA" y "PINA" normalizan igual* (medido en
  `docs/verifications.md` §5) — y eso **sí** sería perder sinónimos, justo lo que el criterio 3
  prohíbe.

### 6.3 Acoplamiento 13 — TypeORM 1.x: un `update`/`delete` con criterio vacío **LANZA**

El borrado es `delete({ id: In(idsAprobados) })` y el `UPDATE` de reasignación lleva su `where`
explícito. **Los dos criterios se construyen en runtime a partir de la lista aprobada, y una lista
vacía los dejaría vacíos.** En TypeORM 1.x eso **lanza** en vez de afectar la tabla completa — es la
red de seguridad, no el comportamiento deseado. Por eso el paso 1 rechaza la lista vacía con un 400
**antes** de llegar ahí, espejando el `if (aBorrar.length > 0)` de
`TariffsService.sincronizarSinonimos`. *Si se ignora:* un 500 en producción, y en versiones
anteriores de TypeORM, **el borrado de los 11,306 aranceles**. Además, `select` va como **objeto por
columna** (`{ id: true, code: true }`), nunca `string[]`.

### 6.4 Las DOS restricciones de `synonyms` — el acoplamiento propio de esta feature

Verificadas leyendo `sql/001-esquema.sql` (tabla `synonyms`, líneas ~249-262). **Las dos deciden el
orden de las operaciones dentro de la transacción; no son detalle de implementación.** La columna del
texto del término se llama **`description`** (`text NOT NULL`) — **no `text`** —, tanto en la tabla
como en `Synonym.description` de la entidad, y todo este diseño la nombra así.

#### (i) `fk_synonyms_tariff … ON DELETE CASCADE` — el borrado silencioso

```sql
CONSTRAINT fk_synonyms_tariff FOREIGN KEY (tariff_id)
  REFERENCES tariffs (id) ON DELETE CASCADE
```

Borrar la fila de `tariffs` de uno de los 158 **borra en silencio todos los sinónimos que cuelguen de
ella**. No falla, no avisa, no queda rastro: es exactamente el modo de falla contra el que existe el
criterio 3. Por eso el paso 6 de §4.3 —reasignar los sinónimos propios al arancel destino— va
**ANTES** del paso 8 —el `DELETE`—, y ese orden es parte del contrato de la operación. *Si se
invierte:* los términos desaparecen, el lote termina en verde, los conteos de §4.7 cuadran por
casualidad (la resta de filas de `synonyms` se confundiría con las omitidas por duplicado) y nadie se
entera hasta que alguien busca un término que ya no existe. Lo fijan las pruebas **17** y **25**.

#### (ii) `uq_synonyms_tariff_desc UNIQUE (tariff_id, description)` — la colisión

```sql
CONSTRAINT uq_synonyms_tariff_desc UNIQUE (tariff_id, description)
```

Al mover el texto de un candidato bajo su arancel real, **puede chocar con un sinónimo que ese
arancel ya tenga con la misma descripción**, y lo mismo vale para cada sinónimo propio que se
reasigna. PostgreSQL responde `23505`.

**Decisión: se omite el duplicado y se reporta. NO se aborta el lote.** El término no se pierde —ya
vive en el destino— y abortar 158 renglones por una repetición sería castigar a la persona que
revisó el informe por un dato viejo. Cada omisión se cuenta en `omitidosPorDuplicado` /
`sinonimosOmitidosPorDuplicado`, se anota en el `snapshot` del respaldo y sale en la respuesta:
**omitir en silencio sí sería inaceptable**.

**Cómo se implementa, y por qué no basta con atrapar el error:** se comprueba **antes** con un
`exists` sobre `(tariff_id = destino, description = <texto crudo>)`, espejando
`TariffImportService.importarSinonimos`. **En PostgreSQL un error dentro de una transacción la aborta
entera**: un `try/catch` alrededor del `INSERT` deja la transacción en estado fallido y todo lo
demás revienta después. La alternativa aceptable sería `ON CONFLICT DO NOTHING` o un `SAVEPOINT` por
renglón; se prefiere el `exists` porque es el precedente de la casa y porque **hay que contar** la
omisión, no sólo evitarla.

**Y un matiz que conviene dejar escrito:** el `HttpExceptionFilter` traduce `23505` a **409 con
mensaje de negocio**, pero eso sólo aplica si el error llega a salir por HTTP. Aquí hablamos de un
**servicio de migración dentro de una transacción**: el 409 llegaría al cliente con el lote completo
ya revertido, que es justo el resultado que este diseño evita. El filtro es la red al final del
camino, no el manejo del caso.

**¿Cuántos casos podrían ser?** Entre **0 y 158** por el término del propio candidato, más entre 0 y
el total de sinónimos propios por los reasignados. **No se estima aquí y no se puede:** lo mide el
campo `duplicateOnParent` del informe (cubo **D** del resumen) contra la base real — caso **B-C2**.
Lo único que se puede afirmar hoy, y con fuente: el comentario de `src/tariffs/entities/
synonym.entity.ts` documenta que *"sin esta restricción el mismo término se repite en el mismo
arancel: en los datos reales había **215 filas** así"*. Es decir, **la repetición de términos es un
fenómeno medido de este catálogo, no hipotético**, y lo prudente es dar por hecho que las colisiones
serán distintas de cero y diseñar para ellas — que es lo que hace este documento.

### 6.5 Acoplamiento 7 — `ResponseInterceptor` global

Los tres endpoints devuelven **su DTO desnudo**. El interceptor global ya envuelve en
`{ statusCode, message, resource, isError }`. *Si se ignora:* doble envoltura y el front recibiendo
`resource.data`. (No aplica el caso binario de `@Res()` de la exportación: aquí todo es JSON.)

### 6.6 Acoplamiento 9 — no hay `ValidationPipe` global

Cada uno de los tres endpoints declara su `new ZodValidationPipe(...)` con su esquema. *Si se
ignora:* el endpoint **acepta cualquier cuerpo sin fallar** — y aquí el cuerpo es la lista de ids que
se van a borrar.

### 6.7 Acoplamientos 10 y 11 — el nivel se deduce, el árbol tiene huecos

El `level` **no se acepta del cliente en ningún punto** de esta feature: se lee de la fila y se
revalida contra `tariff-code.ts`. Y el hecho de que el árbol tenga huecos es lo que hace **correcto**
recolgar los hijos del candidato en el destino (§4.5): una relación n2 → n5 no es corrupción, hay
4,745 legítimas.

### 6.8 Acoplamiento 12 — los `bigint` y los `numeric` llegan como STRING

`id`, `parent_id`, `tariff_id` y `dai` son **cadenas** del driver `pg`. Las comparaciones de ids son
entre cadenas, los `Set`/`Map` de ids se indexan por cadena, y `dai` **no se convierte a número** en
ningún punto de esta feature: viaja tal cual al `snapshot` y al DTO del informe se expone como
`number | null` **una sola vez**, en el borde de salida, como hace `TariffsService.aDto`. *Si se
ignora:* comparaciones que fallan en silencio y pérdida de exactitud en un porcentaje de negocio.

### 6.9 Orden de declaración de las rutas — el defecto que este repositorio ya pagó una vez

`TariffsController` tiene `@Get(':id')` y `@Post(':id/synonyms')`. NestJS resuelve en el **orden de
declaración**. Las tres rutas nuevas van **antes** de ellas, igual que `search`, `export`, `import` e
`import/synonyms`. El comentario del controlador lo documenta con el caso real:
`POST /tariffs/import/synonyms` entraba por `agregarSinonimo` con `id = "import"` y **nunca fue
alcanzable**. *Si se ignora:* `GET /tariffs/synonym-candidates` devuelve 404 de "arancel no
encontrado", y `POST …/apply` responde 400 de validación. Lo fija la prueba #7.

### 6.10 Acoplamientos 17 y 18 — guards

Los endpoints cuelgan del `TariffsController` existente, que ya declara
`@UseGuards(SessionGuard, RolesGuard)` **en ese orden** (`RolesGuard` lee `request.usuario`, que pone
`SessionGuard`) y cuyo módulo ya importa `AuthModule`. Los tres llevan **`@Roles(UserRole.Admin)`**.
*Si se ignora el `@Roles`:* cualquier usuario autenticado —incluidos los de rol `Client`— puede
borrar aranceles, y **ningún test lo notaría** si no existiera la prueba #6.

### 6.11 Acoplamiento 19 — Winston escribe a archivo rotado

Se registran **el id del lote, los conteos y los ids afectados**. **Nunca** un `JSON.stringify` del
`snapshot` ni de las descripciones. *Si se ignora:* el catálogo, renglón por renglón, queda
persistido en `logs/` — que está en `.gitignore` precisamente porque su contenido es material de
diagnóstico.

### 6.12 Acoplamiento 2 — dos pools contra la misma base

`applied_by` referencia `auth_user`, que es tabla de **better-auth** y **no participa de las
transacciones de TypeORM**. Aquí no hay problema porque sólo se **lee** el id que ya trae la sesión,
pero conviene dejarlo escrito: **no se puede hacer nada atómico entre un usuario y un arancel**, y
creerlo es corrupción silenciosa. El `ON DELETE SET NULL` de `fk_cleanup_batch_author` es lo que
mantiene el respaldo vivo si el administrador se da de baja.

### 6.13 Acoplamiento 14 — `eslint --fix` borra aserciones necesarias

El hook `PostToolUse` corre `eslint --fix` en **cada** guardado. No se escribe código que necesite
`n as TariffLevel` ni `spread` sobre fixtures anotados con el tipo de la entidad (usar `satisfies`).
El `level` de las filas crudas se tipa como `TariffLevel` desde el principio, igual que hace
`FilaArancel` en `tariffs.service.ts`, en vez de como `number` con aserción al indexar.

### 6.14 La bitácora de búsquedas — **no hay nada que arreglar**, y conviene decir por qué

Se revisó `sql/001-esquema.sql` y `src/searches/entities/search.entity.ts`: la tabla `searches` tiene
`id`, `term`, `scope`, `results`, `user_id`, `created_at`. **No guarda ningún id de arancel** y su
única llave foránea es `fk_searches_user` hacia `auth_user`. **Ninguna búsqueda registrada apunta a
los ids que se van a borrar**, así que no hay referencias colgantes, no hay migración de bitácora y
no hay nada que limpiar.

Sí hay un efecto informativo que vale la pena declarar: la columna `results` de los registros
anteriores queda **históricamente correcta pero no comparable** — una búsqueda que devolvió N
aranceles puede devolver N−1 después de la limpieza, encontrando el mismo término por sinónimo. No se
reescribe: reescribir historia para que cuadre con el presente es peor que un número incómodo.
`SearchesService.sinResultados` **no se ve afectada** en su lógica.

### 6.15 Riesgo: ids que el front ya tiene guardados

Los 158 ids borrados dejan de resolver. Un enlace profundo del front a `/tariffs/<id>` responderá 404
"Arancel no encontrado" — que es la respuesta correcta. El repositorio hermano puede querer redirigir
al arancel destino; **este diseño no lo resuelve** y sólo lo declara, porque el front no es este
repositorio. El respaldo permite reconstruir el mapeo `id borrado → id destino` cuando se necesite
(`synonym_cleanup_items`).

### 6.16 Riesgo: concurrencia

Si alguien edita un candidato desde la aplicación mientras corre el lote, el `SELECT … FOR UPDATE` del
paso 2 serializa: o la edición espera, o el lote revalida y rechaza. **El procedimiento de Nivel B
exige de todos modos ventana sin usuarios**, porque una operación que borra filas no se hace con
gente capturando.

---

## 7. Alternativas descartadas

### 7.1 Aplicar la regla "el padre es el arancel real" automáticamente a los 158

**Descartada por D11.** Es la opción barata y es exactamente lo que el motivo de `needs_design`
prohíbe. La relación n5 → n5 prueba que **una** de las dos filas está mal, no cuál; los candidatos
con DAI capturado son evidencia directa de que la regla se equivocaría; y **la tasa de acierto no se
puede medir desde aquí**, así que ni siquiera se podría decir cuánto daño haría. Un arancel legítimo
borrado y convertido en texto de sinónimo es recuperable desde el respaldo, pero sólo si **alguien se
entera**, y nadie se entera de un borrado que nadie revisó.

### 7.2 Respaldo en un archivo `.json` o `.sql` en disco en vez de en dos tablas

**Descartada por tres motivos.** (i) **No es atómico con el cambio**: el archivo se escribe fuera de
la transacción, así que existe la ventana en la que el cambio se aplicó y el respaldo no. (ii)
**Deposita datos del catálogo en el sistema de archivos del servidor**, y `.gitignore` ya lucha
contra eso (`/sql/*.sql` negado por omisión, `/sql/salida` completo) precisamente porque un archivo
así acaba subido por descuido. (iii) **Depende de la disciplina del operador** para no borrarlo. El
volcado físico de `pg_dump` sí se conserva, pero como red de seguridad externa (§4.6), no como el
mecanismo de reversión.

### 7.3 Un script SQL de una sola vez en `sql/`, sin pasar por `src/`

**Descartada porque sería código sin Nivel A.** `jest` tiene `rootDir: "src"` y `testRegex:
".*\\.spec\\.ts$"` (`package.json`): un `.sql` o un `.mjs` en `scripts/` **no lo alcanza ninguna
prueba**, no entra en la cobertura, y el CHECK 3c no podría trazar ningún criterio. Sería la
operación más destructiva del repositorio, ejecutada sin una sola prueba. Además el harness exige que
la prueba se escriba antes del código, y no hay forma de escribir una prueba de un script suelto.

### 7.4 Emitir el informe como Excel reutilizando `TariffExportService`

**Descartada por alcance, no por mala idea.** Sería cómodo para la revisión humana —y el precedente
existe, con su paginación por keyset y su escritura en flujo. Pero añade el contrato binario contra
el `ResponseInterceptor`, el manejo del error a media escritura y una hoja nueva que el importador no
conoce, todo para un informe de 158 renglones que cabe de sobra en un JSON. **Si la persona que
revisa lo pide, es una vuelta acotada posterior**, no parte de esta feature.

### 7.5 Marcar los 158 como `is_active = false` en vez de moverlos

**Descartada porque no resuelve el problema.** Las filas seguirían siendo aranceles de nivel 5
colgando de aranceles de nivel 5, el árbol seguiría inconsistente, y los términos **seguirían sin
estar en `synonyms`**, que es donde la búsqueda los encuentra de verdad. Sería esconder el problema
en vez de repararlo, y el criterio 3 dejaría de tener sentido.

---

## 8. Verificación (Definición de Hecho)

### 8.1 Nivel A

`pnpm run harness:verify` en **`[OK]`**, con los números **leídos de `docs/verifications.md` §4** (no
de memoria):

| | Valor vigente en `docs/verifications.md` §4 (medido el 2026-09-11) |
|---|---|
| **Advertencias de deuda (baseline)** | **0** |
| **Errores** | 0 |
| **Piso de cobertura** (`rules.cobertura_minima`) | líneas **83** · sentencias **82** · funciones **73** · ramas **65** |
| **Cobertura medida en el baseline** | líneas 86.91 · sentencias 86.05 · funciones 76.66 · ramas 68.62 |

Más advertencias que el baseline = algo nuevo se introdujo, y hay que investigarlo antes de avanzar.
`TariffSynonymCleanupService` nace con sus 23 pruebas propias, así que **no debe bajar la cobertura**;
si el gate informa holgura ≥ 5 puntos, el piso **sube en la misma pasada** (§4 del mismo documento) y
se actualiza también en `feature_list.json → rules.cobertura_minima`.

En fase `red` modo `nuevo` la cobertura **no se evalúa** y el gate tolera fallos de typecheck, lint y
jest **sólo** en los archivos Nivel A del `tdd_contract`.

### 8.2 Nivel B — declarado, obligatorio, y **pendiente en esta máquina**

No se puede ejecutar aquí (§0). Queda **asignado a una persona con acceso a la base real**, y su
declaración —qué caso, qué comando, contra qué base, resultado— va en `progress/impl_<name>.md`.

**Precondiciones, las tres:**
1. Respaldo `pg_dump` tomado **y verificado** (restaurado en base de descarte, conteos cuadrados).
2. `pnpm run db:cargar -- --solo-esquema` aplicado, con las dos tablas de respaldo creadas.
3. Ventana sin usuarios capturando.

| Caso | Qué se prueba | Dónde |
|---|---|---|
| **B-C1** | El informe contra la base real: **lista los 158**, y reporta `|A|`, `|B|`, `|C|`, `|D|`. **Es la medición que responde a §3.3 y la que da la tasa de acierto de la regla propuesta** | Base real, **sólo lectura** |
| **B-C2** | Cuántos de los 158 tienen sinónimos propios y cuántos tienen hijos propios | Base real, sólo lectura |
| **B-C3** | `dryRun: true` sobre el lote completo: conteos esperados, transacción revertida, **la base intacta** | Base real |
| **B-C4** | Aplicar un lote pequeño (3-5 renglones del cubo A) y **restaurarlo**: los conteos vuelven exactamente a `counts.antes` | Base real, tras B-C3 |
| **B-C5** | `ON DELETE CASCADE` de `synonyms` y `SET NULL` de `tariffs` observados de verdad: ningún sinónimo perdido, ningún hijo huérfano | `pnpm run test:e2e:docker` (base **desechable**) |
| **B-C6** | El DDL nuevo aplicado sobre una base existente sin romper la reejecutabilidad de `sql/001-esquema.sql` | Base desechable |
| **B-C7** | La búsqueda sigue encontrando los términos migrados, ahora por `scope=synonyms`, con los índices GIN **sin reconstruir** | Base desechable + base real tras aplicar |
| **B-C8** | Aplicar el lote definitivo, con sus conteos antes/después firmados por la persona que revisó el informe | Base real |

### 8.3 Criterios de `acceptance` cubiertos

| Criterio | Cubierto por |
|---|---|
| 1 — informe que lista candidatos con padre, código y descripción, **sin modificar nada** | Pruebas 1-8 · §2 completa |
| 2 — operación transaccional y reversible desde un respaldo | Pruebas 9-16 · §4.3, §4.6 · casos B-C3, B-C4 |
| 3 — ningún sinónimo se pierde, ningún arancel legítimo se borra | Pruebas 17-26 · §4.4, §4.5, §4.7, **§6.4** · casos B-C2, B-C5 |

Ninguno queda en `pendiente`: la feature es `tdd: true` y CHECKPOINTS.MD lo prohíbe.

---

## 9. Preguntas abiertas / decisiones a confirmar

Lista accionable. Ninguna bloquea escribir la batería de tests; las marcadas **⚠️** sí bloquean
ejecutar contra la base real.

1. **Nombres de las rutas.** `GET /api/tariffs/synonym-candidates`,
   `POST /api/tariffs/synonym-candidates/apply`, `POST /api/tariffs/synonym-candidates/rollback`.
   ¿Se confirman? Son contrato público (D2) y el front hermano tendría que conocerlas.
2. **¿La restauración se expone como endpoint, o se deja como procedimiento SQL documentado?** Este
   diseño la propone como endpoint para que tenga pruebas de Nivel A. La alternativa es menos código
   y menos superficie, pero sin una sola prueba.
3. ⚠️ **¿Quién firma el informe?** La lista aprobada es la entrada de la operación; hace falta una
   persona con autoridad de negocio sobre el catálogo, no sólo un administrador técnico.
4. **¿El sinónimo creado hereda `is_active` del candidato, o nace siempre activo?** Propuesta:
   **hereda** — un arancel dado de baja no debería reaparecer como término activo en la búsqueda.
5. **¿`created_by` del sinónimo nuevo es el administrador que aplica, o el `created_by` original del
   candidato?** Propuesta: **el administrador que aplica** (la fila es nueva y la trazabilidad de
   quién la movió importa); el valor original queda en el `snapshot`.
6. ⚠️ **Los candidatos del cubo C con DAI capturado: ¿se excluyen del alcance de esta feature?**
   Propuesta: **sí**, y se atienden en una feature aparte de *recolgar aranceles mal ubicados*, que es
   un problema distinto. Mezclarlos aquí obliga a que esta operación sepa hacer dos cosas.
7. **¿Se añaden los conteos de las dos tablas de respaldo al bloque de verificación de
   `scripts/db/cargar.mjs`?** Es una línea y hace visible si un lote quedó sin restaurar.
8. **¿Cuánto tiempo se conservan los lotes de respaldo?** Propuesta: **indefinidamente**. Son 158
   renglones como máximo y son la única memoria de una operación destructiva.
9. ⚠️ **¿Existe alguna copia de `sql/salida/003-datos.sql` a la que la persona del Nivel B tenga
   acceso?** Sin datos no hay B-C1, y sin B-C1 no hay informe que firmar.

---

**Esperando "go" del usuario para pasar a la fase RED del implementer.**
