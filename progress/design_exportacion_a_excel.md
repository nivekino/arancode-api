# Diseño — feature #6 `exportacion_a_excel`

**Estado:** `pending`. **Esperando "go" del usuario para pasar a la fase RED del `implementer`.**

**Disparadores** (`.claude/agents/planner.md` §Disparadores, única fuente de verdad):

- **D2** — contrato público nuevo, y **binario**: el `ResponseInterceptor` global envolvería el archivo.
- **D10** — recorrido de varios pasos sobre las dos tablas completas.
- Se añaden dos que el registro de la feature no citó y que este diseño destapó:
  **D1** (el alcance real no estaba especificado: el espejo del importador obliga a decidir hojas,
  columnas y a **corregir un defecto del importador**) y, si se aprueba el endurecimiento del
  `HttpExceptionFilter` de la sección 4.4, **D5** (toca `src/common/**`).

---

## 1. Encabezado y alcance

Cerrar el ciclo del catálogo: hoy sólo se **importa**. Quien mantiene el arancel trabaja corrigiendo
en Excel y volviendo a subir; sin exportación tiene que reconstruir el archivo a mano o pedir un
volcado de la base.

### Qué SÍ toca

| Archivo | Qué |
|---|---|
| `src/tariffs/tariff-export.service.ts` | **nuevo** — la escritura del `.xlsx` en streaming |
| `src/tariffs/dto/tariff.dto.ts` | **+** `exportarArancelesSchema` (contrato de la consulta) |
| `src/tariffs/tariffs.controller.ts` | **+** `GET /tariffs/export` |
| `src/tariffs/tariffs.module.ts` | **+** `TariffExportService` en `providers` |
| `src/tariffs/tariff-import.service.ts` | **dos correcciones acotadas** — ver §4.5. Sin ellas el criterio 2 de `acceptance` es **inalcanzable** |
| `src/main.ts` | **+** `exposedHeaders: ['Content-Disposition']` en `enableCors` — ver §6.9 |
| `src/common/filters/http-exception.filter.ts` | **+** guarda de `headersSent` — ver §4.4. **Es D5 y necesita visto bueno explícito** |
| `test/app.e2e-spec.ts` | **+** bloque `B11` (Nivel B) |

### Qué NO toca

- **`sql/001-esquema.sql`: no se toca.** No hay columna, índice, restricción ni enum nuevo. **No hay
  que correr `pnpm run db:cargar -- --solo-esquema` y no hay que reconstruir los índices GIN de
  trigramas.** (CHECKPOINTS.MD exige esta respuesta explícita; ésta es la respuesta.)
- `src/auth/**`, `auth.config.ts`, las tablas `auth_*`, `bcrypt`. Nada de la autenticación cambia.
- `src/common/interceptors/response.interceptor.ts`: **no se modifica** (ver §4.3 — la exclusión no se
  hace ahí).
- `feature_list.json`, `sql/`, `src/searches/**`. La exportación **no** registra nada en la bitácora de
  búsquedas.
- No se agrega ninguna dependencia npm. `exceljs` ya está instalado (§6.7 más abajo explica por qué eso
  no es negociable hoy).

---

## 2. Contrato confirmado (y PENDIENTES)

### El endpoint

| | |
|---|---|
| **Verbo y ruta** | `GET /api/tariffs/export` |
| **Guards** | los del controlador: `@UseGuards(SessionGuard, RolesGuard)` — ya declarados en `TariffsController`, **en ese orden** |
| **Rol** | `@Roles(UserRole.Admin)` — la justificación está en §2.3 y es una **pregunta abierta** |
| **Validación** | `@Query(new ZodValidationPipe(exportarArancelesSchema))` — obligatorio: **no hay `ValidationPipe` global** |
| **Éxito** | `200` + cuerpo **binario** (`.xlsx`), **sin** el envoltorio `{ statusCode, message, resource, isError }` |
| **Errores** | `401` sin sesión · `403` sin rol · `400` consulta inválida · `404` rama inexistente — **todos antes del primer byte** |

### 2.1 Consulta de entrada — `exportarArancelesSchema`

```
rootId?  string  /^\d+$/     id del arancel raíz de la rama. Ausente = árbol completo.
kind?    'tariffs' | 'synonyms' | 'both'   omisión: 'both'
```

- `rootId` espeja **exactamente** `listarArancelesSchema.parentId` (mismo tipo, misma regex): el árbol
  del front ya tiene ese id a la mano cuando el usuario está parado en una rama.
- `kind` existe para poder bajar una sola hoja. Con `both` (lo normal) el libro trae las dos.
- **No hay `take`/`skip`.** Exportar es justamente lo contrario de paginar hacia el cliente; la
  paginación ocurre **dentro** del servidor (§4.2).

### 2.2 Cabeceras de la respuesta

```
Content-Type:        application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
Content-Disposition: attachment; filename="arancode-completo-2026-09-10.xlsx"
Cache-Control:       no-store
```

- **Sin `Content-Length`.** No se conoce antes de comprimir, y no ponerlo deja la respuesta en
  *chunked*: es lo que permite que un corte a media escritura llegue al cliente como transferencia
  **truncada** y no como archivo completo (§4.4).
- **Nombre de archivo sólo ASCII**, sin acentos: `arancode-completo-<fecha>.xlsx` o
  `arancode-rama-<codigo sin puntos>-<fecha>.xlsx`. Un acento en `Content-Disposition` obliga al
  `filename*=UTF-8''…` de RFC 5987 y los clientes lo tratan distinto entre sí.
- `Cache-Control: no-store` porque el archivo **es el catálogo entero**: no se queda en la caché del
  navegador ni en un proxy intermedio.

### 2.3 Autorización — **exige administrador**, y por qué no es obvio

La regla del repo es *"todo endpoint de **escritura** exige rol de administrador"*
(`CLAUDE.md` §Reglas de negocio críticas). **Exportar es una lectura**, así que la regla **no** decide
este caso: por eso hace falta una decisión escrita y no una inferencia.

**Decisión propuesta: `@Roles(UserRole.Admin)`.** Tres razones, en orden de peso:

1. **Simetría con el importador.** La exportación existe para cerrar el ciclo *corregir y volver a
   subir*, y **subir ya es exclusivo de administradores** (`POST /tariffs/import` lleva
   `@Roles(Admin)`). Un `client` que pueda bajar el archivo no puede hacer nada con él: se le entrega
   el catálogo completo a cambio de ninguna capacidad nueva.
2. **Cambia el costo de la copia masiva.** Hoy un usuario autenticado puede paginar el catálogo con
   `GET /api/tariffs` a 500 filas por petición: son ~23 peticiones deliberadas. Con la exportación son
   **un clic**. El dato no es más secreto, pero sacarlo deja de requerir intención.
3. **`created_by`.** La tabla lleva el id del usuario que capturó cada fila. No se exporta (§4.1), y
   mantener el endpoint en administradores hace que esa decisión no dependa sólo de una lista de
   columnas.

**Argumento en contra, registrado para que la decisión sea honesta:** el punto 2 no es una frontera de
confidencialidad real — quien ya tiene sesión puede armar el mismo archivo paginando. Si el negocio
quiere que cualquier usuario autenticado pueda bajarse su copia para consultarla sin conexión, quitar
`@Roles` es una línea. **Es decisión de Kevin** → §9.

### 2.4 PENDIENTES de confirmar

| # | Qué | Estado |
|---|---|---|
| P1 | El nombre del parámetro `kind` y sus tres valores | **PENDIENTE** — inventado aquí, no existe precedente en el repo |
| P2 | Los nombres de hoja `Aranceles` / `Sinonimos` (sin acento, a propósito) | **PENDIENTE** — los fija este diseño y el importador pasa a depender de ellos |
| P3 | Que exportar exija administrador | **PENDIENTE** — decisión de negocio (§2.3, §9) |
| P4 | El patrón del nombre de archivo | **PENDIENTE** — cosmético, pero lo ve el usuario |
| P5 | Si el front descarga con `<a href>` o con `fetch` | **PENDIENTE** — decide si hace falta `exposedHeaders` (§6.9). Lo lleva la otra sesión (`arancode-web`) |

**Confirmado leyendo el código** (no son supuestos): la ruta `export` debe declararse **antes** de
`@Get(':id')` en el controlador, igual que `@Get('search')` — Nest resuelve en orden de declaración y
con `:id` arriba, `GET /tariffs/export` entraría por ahí con `id = "export"` y devolvería 404.

---

## 3. Precedente de la casa a ESPEJAR (no inventar)

| Pieza nueva | Precedente que se espeja | Dónde |
|---|---|---|
| El servicio de exportación | `TariffImportService` — servicio hermano en el mismo módulo, inyectado en el mismo controlador, con `@InjectDataSource()` | `src/tariffs/tariff-import.service.ts` |
| Traer los sinónimos de un lote de aranceles | `TariffsService.conSinonimos` — **una** consulta con `IN` por página, nunca N+1 ni `LEFT JOIN` que multiplica filas | `src/tariffs/tariffs.service.ts` |
| Acotar una rama por código | `TariffsService.adoptarHuerfanos` + `prefijoDescendientes` — comparación sobre **dígitos**, con `replace(code, '.', '')`, nunca sobre el texto con puntos | `tariffs.service.ts`, `tariff-code.ts` |
| Enumerar lo que SALE | `aDto` de `TariffsService` y `usuarioAdministradoSchema` de la feature #4 — campo por campo, nunca copiando la entidad | `tariffs.service.ts`, `user.dto.ts` |
| Convertir `dai` una sola vez, al salir | `aDto`: `fila.dai === null ? null : Number(fila.dai)` | `tariffs.service.ts` |
| El contrato de la consulta | `listarArancelesSchema` / `buscarArancelesSchema` — un solo esquema de zod del que salen validación, tipo y Swagger | `dto/tariff.dto.ts` |
| Leer celdas de Excel sin `[object Object]` | `textoDeCelda` / `textoDeValor` — al **leer** en los tests de ida y vuelta | `tariff-import.service.ts` |
| Declarar el Nivel B | el bloque `B6` de la suite e2e y la sección *Nivel B — DECLARADO* de `impl_alta_de_usuarios_desde_la_aplicacion.md` | `test/app.e2e-spec.ts`, `progress/` |

---

## 4. Desglose exacto del cambio

### 4.1 El formato del archivo — es aquí donde se decide el alcance real

Dos hojas, en este orden. **Las columnas se enumeran: sale lo que está en la tabla y nada más.**

**Hoja 1 — `Aranceles`** (la lee `importarAranceles`)

| Col | Encabezado | ¿La lee el importador? | Por qué está |
|---|---|---|---|
| A | `code` | **Sí** (alias `code`) | llave de negocio, única en la base |
| B | `description` | **Sí** (alias `description`) | |
| C | `dai` | **Sí** (alias `dai`) | **celda vacía cuando es `null`**, jamás `0` |
| D | `level` | No | informativa: el nivel lo **deduce** el importador del código |
| E | `parentCode` | No | informativa: el padre lo **recalcula** el importador |
| F | `externalReference` | **No** | informativa. Editarla en Excel **no** tiene efecto al reimportar |
| G | `isActive` | **No** | idem |

**Hoja 2 — `Sinonimos`** (la lee `importarSinonimos`)

| Col | Encabezado | ¿La lee el importador? | Por qué está |
|---|---|---|---|
| A | `code` | **Sí** | el código del arancel dueño del sinónimo |
| B | `description` | **Sí** | el texto del sinónimo |
| C | `tariffDescription` | No | la descripción del arancel, para que quien edita sepa qué está tocando |
| D | `isActive` | No | informativa |

**Lo que NO sale, y por qué:**

- **`id` y `parentId`.** Son `bigint` de esta base; en otra instalación no significan nada, y el
  importador reconstruye el árbol desde el código. Exportarlos invita a que alguien los edite.
- **`created_by`.** Es un id de `auth_user`: identidad de una persona, en un archivo que sale del
  edificio. `CLAUDE.md` es explícito sobre datos de usuarios.
- **`created_at` / `updated_at`.** Ruido de auditoría que el importador no lee.

**Trampas de encabezado verificadas contra `mapearColumnas`** (el casamiento es por **igualdad exacta**
del encabezado normalizado, y gana el **primero** que aparece):

- `partida` y `arancel` son alias de **`code`**. Ninguna columna se llama así. En particular la columna
  del nivel se llama `level` y **no** `Arancel`: con ese encabezado el importador leería el nivel como
  si fuera el código.
- `nombre`, `termino` y `sinonimo` son alias de **`description`**. Por eso la columna informativa de la
  hoja 2 se llama `tariffDescription` y no `nombre del arancel`.
- `arancel dai`, `porcentaje` y `tasa` son alias de **`dai`**.
- `level`, `parentcode`, `externalreference`, `isactive`, `tariffdescription` **no** están en ninguna
  lista de alias: son inertes para el importador. Comprobado leyendo `mapearColumnas`.

**Verificado ejecutando `exceljs` 4.4.0 (no de memoria):**

- `null` en la celda de `dai` vuelve como `ValueType.Null` → `textoDeCelda` devuelve `''` →
  `numeroDeCelda` devuelve `null`. **"Sin DAI" y "DAI de 0%" siguen siendo cosas distintas** después
  de la ida y vuelta, que es lo que el comentario de `dai` en `tariff.dto.ts` protege.
- Una descripción que empieza con `=` se escribe como `ValueType.String` (3), **no** como
  `ValueType.Formula` (6). No hay inyección de fórmulas por esta vía.
- Un libro de **11,306 + 30,000 filas** pesa **~0.95 MB**. Con los datos reales de hoy
  (`progress/history.md`: 11,306 aranceles y **2,839 sinónimos**) el archivo queda **muy por debajo**
  del tope de 5 MB de `TAMANO_MAXIMO_ARCHIVO` y de los 20,000 renglones de `MAXIMO_RENGLONES`. **El
  archivo exportado se puede volver a subir sin tocar ningún tope.** La holgura de la hoja de aranceles
  es de 8,694 renglones: cuando se acerque, el tope del importador es lo que hay que subir, y es una
  decisión, no un ajuste.

### 4.2 Memoria acotada — cómo se pagina y cómo se escribe

**Hallazgo que cambia el diseño: `queryBuilder.stream()` NO se puede usar.** TypeORM 1.1.1 lo declara
(`SelectQueryBuilder.stream(): Promise<ReadStream>`), pero el driver lo resuelve con
`PlatformTools.load("pg-query-stream")` y **ese paquete no está instalado** (`node_modules` sólo tiene
`pg@8.23.0`). En ejecución lanza *"To use streams you should install pg-query-stream package"*: un 500
en producción, no un error de compilación. Instalarlo sería **D9** — y hoy está bloqueado por §6.7.

**Por lo tanto: paginación por keyset (método *seek*), no `OFFSET`.**

```
-- página de aranceles, N = 1000
SELECT id, code, description, dai, external_reference, level, is_active, parent_id
FROM tariffs
WHERE code > :ultimoCodigo                    -- keyset; primera página: ''
  [AND replace(code, '.', '') LIKE :prefijo]  -- sólo si hay rama
ORDER BY code ASC
LIMIT 1000
```

- **Keyset y no `OFFSET`**: con `OFFSET 10000` PostgreSQL vuelve a recorrer y descartar las 10,000
  filas anteriores en **cada** página; el costo del export crece con el cuadrado del tamaño del
  catálogo. Con `code > :ultimoCodigo` cada página entra por el índice de `uq_tariffs_code`.
- `code` es **UNIQUE** en la base, así que sirve como cursor sin desempate. Es la misma columna por la
  que ordena `TariffsService.listar`, así que el archivo sale en el orden que el usuario ya conoce.
- **La rama** se acota con `replace(code, '.', '') LIKE :prefijo`, espejando `adoptarHuerfanos`. Sobre
  el texto con puntos, el prefijo `'34'` casa con `'34.01'` **y** con `'3401.10.00'` de otro capítulo.
  Coste conocido: esa comparación es una expresión y **no** usa el índice de `code` — recorrido
  completo de tabla, aceptable en una operación puntual. Se anota aquí para que nadie lo "descubra"
  después.
- **El sinónimo se trae por página**, con **una** consulta `WHERE tariff_id IN (:...ids)` sobre los
  ≤1000 ids de la página: espejo literal de `conSinonimos`. Nunca una consulta por arancel.

**La escritura: `ExcelJS.stream.xlsx.WorkbookWriter`.** Comprobado en `node_modules/exceljs` 4.4.0 —
existe, está tipada en `index.d.ts` (`stream.xlsx.WorkbookWriter`, `commit(): Promise<void>`) y se
construye con `{ stream: res, useSharedStrings: false, useStyles: false }`.

```
row.commit()        →  worksheet._commitRow()  →  saca la fila de this._rows y la escribe al zip
worksheet.commit()  →  cierra la hoja
workbook.commit()   →  cierra el zip y termina el stream
```

Tres reglas que hacen que la memoria quede acotada de verdad:

1. **`row.commit()` en cada fila.** Sin eso las filas se acumulan en `worksheet._rows` y el "streaming"
   es un buffer con otro nombre. Verificado en `lib/stream/xlsx/worksheet-writer.js`.
2. **`useSharedStrings: false`.** La tabla de cadenas compartidas es un diccionario **global** del
   libro: con ella activada, las 11,306 descripciones viven en memoria hasta el final.
3. **Las hojas se escriben en SERIE: `Aranceles` completa y `commit()`, y hasta entonces `Sinonimos`.**
   Intercalar filas de dos hojas *parece* funcionar (probado con 3 filas: el archivo sale válido),
   pero funciona porque cada `WorksheetWriter` acumula su entrada del zip — es decir, vuelve a meter
   todo en memoria. La serie es la garantía; lo otro es la casualidad.

Medido con `node --max-old-space-size=256`: 11,306 + 30,000 filas escritas y releídas, **RSS 86 MB**.

### 4.3 El contrato binario contra el `ResponseInterceptor` global

**El problema.** `ResponseInterceptor` está registrado con `APP_INTERCEPTOR` en `AppModule` y hace
`map((resource) => ({ statusCode, message: 'OK', resource, isError: false }))` sobre **toda** respuesta
exitosa. Devolver el archivo desde el handler lo mete dentro de `resource` y lo serializa como JSON: el
cliente recibe un `.xlsx` que no es un `.xlsx`.

**La solución: `@Res() res: Response` SIN `passthrough`.** Verificado leyendo
`node_modules/@nestjs/core/router/router-execution-context.js`:

```js
isResponseHandled(instance, methodName, paramsMetadata) {
  const hasResponseOrNextDecorator = paramsMetadata.some(({type}) => type === RESPONSE || type === NEXT);
  const isPassthroughEnabled = this.contextUtils.reflectPassthrough(instance, methodName);
  return hasResponseOrNextDecorator && !isPassthroughEnabled;
}
// …
return async (result, res) => {
  result = await this.responseController.transformToResult(result);
  !isResponseHandled && (await this.responseController.apply(result, res, httpStatusCode));
  return res;
};
```

Con `@Res()` sin `passthrough`, `isResponseHandled` es `true` y **`apply()` no se llama**: el envoltorio
que el interceptor construye existe en memoria un instante y **nunca llega al socket**. El handler
escribe la respuesta él mismo y **devuelve `undefined`**.

Esto es importante: **no se excluye la ruta del interceptor, se excluye la respuesta del interceptor**.
El interceptor no se modifica, así que **ningún otro endpoint cambia de comportamiento**. Ése es
precisamente el riesgo de D5 que este diseño evita.

El precio: la exclusión es **implícita**. Si alguien añade `passthrough: true` a ese `@Res()`, el
envoltorio vuelve y el archivo se rompe. La defensa es una prueba de Nivel A que fija que el handler
**devuelve `undefined`** y escribe por `res` (T15 en la batería), más el comentario en el código.

### 4.4 El error a media escritura — cabeceras ya enviadas

**Dos fases, y la frontera entre ellas es el primer byte.**

**Fase 1 — antes del primer byte.** Validación de la consulta (zod), resolución de `rootId` a su
`code` con un `findOne` (404 si no existe). Todo lo que pueda fallar aquí es una `HttpException`
normal: el `HttpExceptionFilter` responde con el formato estándar y el cliente ve un JSON de error.
**Todo lo que se puede validar, se valida aquí.**

**Fase 2 — después del primer byte.** Ya se escribieron `Content-Type`, `Content-Disposition` y parte
del zip. Aquí **el formato de error del repo ya no existe**: el filtro hace
`response.status(statusCode).json(body)` y sobre una respuesta con cabeceras enviadas eso no responde
un 500 — **revienta dentro del propio filtro** (`ERR_HTTP_HEADERS_SENT` / escritura después de `end`),
y el cliente se queda con un `.xlsx` **truncado que dice HTTP 200**.

Y ése es el modo de falla caro: un zip truncado que Excel **abre** con menos filas. El usuario lo
corrige, lo vuelve a subir, y el importador —que es reentrante y no destructivo— procesa sólo lo que
llegó. **Nada falla en ningún punto y el catálogo queda a medias.**

**Lo que se hace:**

1. El servicio **envuelve toda la fase 2 en `try/catch`** y **nunca relanza** una vez empezada.
2. En el `catch`: registrar con `WinstonLoggerService` (mensaje y alcance — **nunca** filas ni
   descripciones, acoplamiento #19) y **abortar la respuesta**: `res.destroy(error)`. Sin `res.end()`.
   Sin `Content-Length` (§2.2), el cliente ve una transferencia **incompleta** y el navegador reporta
   descarga fallida. **Un archivo roto tiene que verse roto.**
3. **Guarda en `HttpExceptionFilter`** — la red de seguridad para lo que se escape (un `error` emitido
   por el zip de forma asíncrona, por ejemplo):

   ```
   if (response.headersSent) { this.logger.error(...); response.destroy(); return; }
   ```

   **Esto es D5:** toca `src/common/**` y aplica a los ~15 endpoints a la vez. El cambio es aditivo y
   sólo entra en una rama que hoy **es un crash**, así que no puede empeorar ningún camino actual, y
   deja cubierto cualquier endpoint que streamee en el futuro. **Necesita el visto bueno de Kevin**
   → §9. Si se rechaza, el punto 2 sigue siendo suficiente para esta feature; lo que se pierde es la
   red.

### 4.5 El espejo del importador — dos correcciones **obligatorias**

> Sin estas dos, el criterio *"se puede volver a importar sin perder ni duplicar nada"* **no se
> cumple**, por mucho que el exportador esté bien.

**(a) DEFECTO: la deduplicación por código se aplica también al importar sinónimos.**

`leerArchivo` es compartido por los dos modos y lleva, sin condición:

```ts
if (codigosVistos.has(normalizado.code)) {
  rechazados.push({ fila: n, code: normalizado.code,
    motivo: 'El codigo esta repetido antes en el mismo archivo' });
  continue;
}
codigosVistos.add(normalizado.code);
```

Un archivo de sinónimos tiene, **por definición**, el mismo código repetido una vez por término. Hoy
`POST /api/tariffs/import/synonyms` **conserva sólo el primer sinónimo de cada arancel y rechaza el
resto**. La hoja `Sinonimos` exportada perdería, al reimportarse, todo lo que no sea el primer término
de cada arancel.

Es un defecto **preexistente**, no algo que introduzca esta feature; se destapa porque la exportación
es lo primero que produce un archivo de sinónimos completo. La regla que el comentario de la clase
defiende (*"un código repetido aborta el lote entero"*) es razonamiento del modo **aranceles**: para
sinónimos la restricción real es `UNIQUE (tariff_id, description)`, y ésa **ya** la atiende
`importarSinonimos` con su `exists()` previo.

**Corrección acotada:** `leerArchivo(buffer, modo)` deduplica por `code` **sólo** en modo `tariffs`;
en modo `synonyms` deduplica por la pareja `(code, description)` — que es exactamente la restricción de
la base. Se conserva el rechazo con su número de fila y su motivo.

**(b) La selección de hoja.** `leerArchivo` toma `libro.worksheets[0]` y punto. Con un libro de dos
hojas, subirlo a `/import/synonyms` leería la hoja **`Aranceles`** e **importaría las descripciones de
los aranceles como si fueran sinónimos** — que es, literalmente, el defecto que la regla #1 de la clase
existe para evitar (*"sinónimos guardados como aranceles de nivel 5"*), en espejo.

**Corrección acotada:** cada modo busca **su** hoja por nombre (`Aranceles` / `Sinonimos`) y, si no la
encuentra, **cae a `worksheets[0]`**. La compatibilidad hacia atrás es total: cualquier archivo de una
sola hoja —todos los que existen hoy— se lee exactamente igual que antes.

### 4.6 Comportamiento del importador ante lo que el exportador produce

| Escenario | Qué hace el importador | ¿Cumple el criterio? |
|---|---|---|
| Reimportar la hoja `Aranceles` sin cambios | `find` por `code` → existe → **`save` de actualización** (descripción y DAI). `arancelesCreados: 0`, `arancelesActualizados: 11306` | **Sí.** Ni pierde ni duplica |
| Reimportar con una descripción corregida | Actualiza esa fila | **Sí** |
| Reimportar con un código **nuevo** añadido a mano | Lo crea y le resuelve padre entre sus ancestros, del más cercano al más lejano | **Sí** |
| Reimportar la hoja `Sinonimos` sin cambios | Con la corrección (a): cada fila cae en `exists()` → `rechazados` con motivo *"El arancel ya tiene ese sinonimo"*. `sinonimosCreados: 0` | **Sí** para el criterio (no duplica, no pierde), pero el **reporte sale ruidoso**: 2,839 "rechazados" que en realidad son "sin cambio". → §9 |
| Fila con `externalReference` o `isActive` editados en Excel | **Se ignoran en silencio.** El importador sólo lee `code`, `description`, `dai` | **Riesgo de expectativa.** Se mitiga documentándolo en Swagger y en el propio archivo |
| La fila `SIN-CODIGO-8685` | Se exporta tal cual; al reimportar, `normalizarCodigo` devuelve `null` → **un `rechazado`** con motivo claro. La fila de la base **no se pierde**: el importador no borra | Tolerable. Es exactamente la feature **#3** (`corregir_arancel_sin_codigo`, `blocked`) → §9 |

### 4.7 Firmas nuevas

```ts
// src/tariffs/tariff-export.service.ts
@Injectable()
export class TariffExportService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource,
              @Inject(APP_LOGGER) private readonly logger: LoggerService) {}

  /** Resuelve la rama y devuelve el nombre de archivo. Fase 1: puede lanzar 404. */
  async prepararAlcance(dto: ExportarArancelesDto): Promise<AlcanceExportacion>;

  /** Fase 2: escribe el .xlsx en el stream. NUNCA relanza una vez empezado. */
  async escribir(alcance: AlcanceExportacion, destino: Writable): Promise<void>;
}
```

`prepararAlcance` separada de `escribir` **es** la frontera de la §4.4, y la hace verificable en una
prueba unitaria en vez de dejarla como una convención.

```ts
// src/tariffs/tariffs.controller.ts  — ANTES de @Get(':id')
@Get('export')
@Roles(UserRole.Admin)
@ApiOperation({ summary: 'Exporta el arbol y los sinonimos a un archivo de Excel' })
@ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
@ApiResponse({ status: 200, schema: { type: 'string', format: 'binary' } })
@ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
@ApiResponse({ status: 404, description: 'La rama indicada no existe' })
async exportar(
  @Query(new ZodValidationPipe(exportarArancelesSchema)) consulta: ExportarArancelesDto,
  @Res() res: Response,          // SIN passthrough: ver el comentario y §4.3
): Promise<void> { … }
```

`import type { Response } from 'express'` — igual que `response.interceptor.ts` y
`http-exception.filter.ts`. Es seguro: `@Res()` no se resuelve por `design:paramtypes` (no es una
dependencia inyectada ni pasa por un pipe), así que la nota de `tsconfig.json` sobre `import type` no
aplica aquí.

**Swagger:** `@ApiResponse({ schema: { type: 'string', format: 'binary' } })` **a mano**, no con
`esquemaSwaggerSalida`: no hay esquema de zod que describa un binario, y forzarlo sería inventar un
contrato.

---

## 5. Batería de tests — el plan de trabajo

**`red_modo: nuevo`.** Nada de esto existe: los métodos no existen, los decoradores no están puestos,
y las dos correcciones del importador (§4.5) son comportamiento que hoy **no** ocurre. La batería
**falla en disco**. En particular, T19 (*"importa todos los sinonimos de un mismo arancel"*) falla
contra el código actual porque el código actual hace lo contrario — y ése es el rojo más valioso de la
feature.

**Archivos del `tdd_contract`:**
`src/tariffs/tariff-export.spec.ts` (nuevo) · `src/tariffs/tariff-import.service.spec.ts` (se amplía) ·
`src/tariffs/tariffs.controller.spec.ts` (se amplía) ·
`src/common/filters/http-exception.filter.spec.ts` (se amplía, sólo si se aprueba §4.4.3).

| # | `it()` | Archivo | Nivel | Criterio |
|---|---|---|---|---|
| **T1** | `exporta el arbol completo cuando la consulta no indica rama` | `tariff-export.spec.ts` | A | 1 |
| **T2** | `exporta solo la rama pedida, comparando sobre los digitos del codigo` | `tariff-export.spec.ts` | A | 1 |
| **T3** | `responde 404 si la rama pedida no existe, antes de escribir un solo byte` | `tariff-export.spec.ts` | A | 1 |
| **T4** | `el libro trae la hoja Aranceles y la hoja Sinonimos, en ese orden` | `tariff-export.spec.ts` | A | 1 |
| **T5** | `la hoja Sinonimos trae el codigo del arancel dueño de cada sinonimo` | `tariff-export.spec.ts` | A | 1 |
| **T6** | `la hoja Aranceles lleva los encabezados code, description y dai que el importador reconoce` | `tariff-export.spec.ts` | A | 2 |
| **T7** | `ninguna columna se llama arancel ni partida, que son alias del codigo` | `tariff-export.spec.ts` | A | 2 |
| **T8** | `un DAI ausente sale como celda vacia y no como cero` | `tariff-export.spec.ts` | A | 2 |
| **T9** | `no exporta id, parentId ni created_by` | `tariff-export.spec.ts` | A | 2 |
| **T10** | `el archivo generado se relee con la misma API que usa el importador` | `tariff-export.spec.ts` | A | 2 |
| **T11** | `pide los aranceles por paginas con keyset sobre el codigo, no con offset` | `tariff-export.spec.ts` | A | 3 |
| **T12** | `escribe y descarta cada pagina: nunca acumula mas de una en memoria` | `tariff-export.spec.ts` | A | 3 |
| **T13** | `trae los sinonimos de cada pagina en UNA consulta, no una por arancel` | `tariff-export.spec.ts` | A | 3 |
| **T14** | `cierra la hoja Aranceles antes de abrir la de Sinonimos` | `tariff-export.spec.ts` | A | 3 |
| **T15** | `escribe en la respuesta y no devuelve cuerpo, para que el ResponseInterceptor no lo envuelva` | `tariff-export.spec.ts` | A | 1 |
| **T16** | `declara el Content-Type de xlsx y un Content-Disposition de descarga sin acentos` | `tariff-export.spec.ts` | A | 1 |
| **T17** | `no fija Content-Length, para que un corte a media escritura se vea truncado` | `tariff-export.spec.ts` | A | 2 |
| **T18** | `un fallo a media escritura aborta la respuesta en vez de cerrar un archivo incompleto` | `tariff-export.spec.ts` | A | 2 |
| **T19** | `un fallo a media escritura se registra sin volcar filas al log` | `tariff-export.spec.ts` | A | 2 |
| **T20** | `el endpoint de exportacion exige rol de administrador` | `tariffs.controller.spec.ts` | A | 1 |
| **T21** | `la ruta export se declara antes de la ruta por id` | `tariffs.controller.spec.ts` | A | 1 |
| **T22** | `importa todos los sinonimos de un mismo arancel, no solo el primero` | `tariff-import.service.spec.ts` | A | **2** |
| **T23** | `rechaza el mismo sinonimo repetido en el archivo, que es la restriccion real de la base` | `tariff-import.service.spec.ts` | A | 2 |
| **T24** | `sigue rechazando el codigo repetido cuando lo que se importan son aranceles` | `tariff-import.service.spec.ts` | A | 2 |
| **T25** | `la importacion de aranceles lee la hoja Aranceles del archivo exportado` | `tariff-import.service.spec.ts` | A | 2 |
| **T26** | `la importacion de sinonimos lee la hoja Sinonimos y no la de aranceles` | `tariff-import.service.spec.ts` | A | 2 |
| **T27** | `un archivo de una sola hoja se sigue leyendo igual que hasta hoy` | `tariff-import.service.spec.ts` | A | 2 |
| **T28** | `reimportar el archivo exportado actualiza y no crea ningun arancel` | `tariff-import.service.spec.ts` | A | 2 |
| **T29** | `con las cabeceras ya enviadas registra y destruye la respuesta en vez de intentar escribir JSON` | `http-exception.filter.spec.ts` | A | 2 |

**Notas de ejecución de la batería** (para el `implementer`, no son opinables):

- T10, T25–T28 **generan un `.xlsx` de verdad en memoria** con `WorkbookWriter` sobre un
  `PassThrough`, y lo releen con `libro.xlsx.load(...)` — la misma API del importador. No se comparan
  cadenas XML.
- T11–T14 se verifican sobre **mocks tipados** del `DataSource` (`jest.Mocked<Pick<…>>`), contando
  llamadas y comprobando los parámetros del keyset. No `any`, no `as jest.Mock`.
- T7 y T9 se afirman contra la **fila de encabezado real** del libro generado, no contra una constante
  del propio código de producción: si no, la prueba se mueve con el defecto.
- T18/T19 inyectan un fallo en la **segunda** página, con el stream ya abierto.
- **Ojo `eslint --fix` (acoplamiento #14):** los *fixtures* de entidad en los specs se declaran con
  `satisfies`, no con anotación de tipo, o `no-misused-spread` tumba el archivo en el guardado.

### Lo que queda forzosamente en Nivel B

Las pruebas de arriba corren con `DataSource` simulado. **No demuestran** nada de esto, y por
construcción no pueden:

| | Qué comprobar | Cómo |
|---|---|---|
| **B11** | **La ida y vuelta completa contra PostgreSQL real:** exportar lo sembrado, volver a subir el mismo archivo a `/api/tariffs/import` y a `/api/tariffs/import/synonyms`, y verificar que `count(tariffs)` y `count(synonyms)` **no cambian** y que `arancelesCreados` y `sinonimosCreados` son `0`. Es el criterio 2 entero | bloque nuevo en `test/app.e2e-spec.ts`, `pnpm run test:e2e:docker` |
| **B12** | **Que el envoltorio estándar NO aparece** en la cadena real de Express, con el interceptor y el filtro globales puestos: los dos primeros bytes del cuerpo son `PK` | mismo bloque |
| **B13** | **403 para un `client`** en la cadena real de guards. T20 sólo prueba que el decorador está puesto | mismo bloque, junto a `B6` |
| **B14** | **Memoria acotada con los 11,306 reales:** exportar con `--max-old-space-size` acotado y medir. Los mocks no tienen 11,306 filas | manual, contra el PostgreSQL desechable de `compose.yaml`. **Nunca contra la base con datos reales** |
| **B15** | **Que el `.xlsx` abre en Excel/LibreOffice** sin aviso de archivo dañado. Ningún test lo dice | manual, una vez |
| **B16** | **Que el front recibe el nombre de archivo** (§6.9): depende de `exposedHeaders` y de si descarga con `fetch` o con `<a href>` | manual, coordinado con `arancode-web` |

---

## 6. Acoplamientos y riesgos

De los **20 acoplamientos ocultos** de `.claude/agents/planner.md`, aplican éstos:

| # | Acoplamiento | Consecuencia concreta si se ignora aquí |
|---|---|---|
| **#7** | `ResponseInterceptor` global | El `.xlsx` sale dentro de `resource` como JSON. **Es la razón de ser de §4.3** |
| **#8** | `HttpExceptionFilter` global | Con cabeceras ya enviadas, `response.status().json()` **revienta dentro del filtro** y el cliente se queda con un zip truncado que dice 200. §4.4 |
| **#9** | No hay `ValidationPipe` global | Sin `ZodValidationPipe` en el `@Query`, un `rootId` arbitrario entra crudo a la consulta. No falla: procesa basura |
| **#10** | El nivel se **deduce** del código | La columna `level` del archivo es **informativa**. Si alguien la hace autoritativa al reimportar, se guarda un código de 11 dígitos con nivel 1 y el árbol queda inconsistente sin que nada falle |
| **#11** | Huecos en el árbol; orden de ancestros | Por eso **no se exporta `parentId`**: el importador recalcula el padre con `codigosAncestros`, del más cercano al más lejano. Exportar el padre e imponerlo pondría ramas enteras en el lugar equivocado, con aspecto válido |
| **#12** | `bigint` y `numeric` llegan como **STRING** | `dai` se convierte con `Number()` **una sola vez**, al escribir la celda — igual que `aDto`. Escribir la cadena `"5.50"` deja una celda de texto que el usuario ve desalineada y que una edición descuidada convierte en basura |
| **#13** | TypeORM 1.x endurece la API | `select` como objeto por columna. Y el keyset **nunca** produce un criterio vacío: la primera página usa `code > ''`, no un `where` construido que pueda quedar vacío (en 1.x eso **lanza**) |
| **#14** | `eslint --fix` borra aserciones necesarias | El hook `PostToolUse` corre en **cada** guardado. No escribir código que necesite `as`; `satisfies` en los fixtures |
| **#16** | ESM puro consumido con `require(esm)` | `exceljs` es CommonJS y ya se importa como `import ExcelJS from 'exceljs'`. El acceso a `ExcelJS.stream.xlsx.WorkbookWriter` funciona con ese mismo import: comprobado en `index.d.ts` y ejecutado |
| **#17 / #18** | Guards por DI en el módulo del controlador, y su **orden** | No cambia nada: se reutiliza el `@UseGuards(SessionGuard, RolesGuard)` que ya está en `TariffsController`, y `TariffsModule` ya importa `AuthModule`. No se declara un guard nuevo |
| **#19** | Winston escribe a **archivo rotado** | En el `catch` de la fase 2 se registran el alcance y el mensaje del error. **Jamás** filas, descripciones ni el contenido del archivo: lo logueado queda en disco |
| **#5** | `synchronize: false`, el esquema lo define el SQL | **No aplica: no se toca el esquema.** Se anota para que el `reviewer` no tenga que deducirlo |
| **#1–#4, #20** | better-auth | **No aplican.** Nada de esto toca la autenticación. Lo único cercano es `created_by`, que **no se exporta** |

### 6.7 El entorno, y lo que NO se hace al respecto

**`pnpm run <script>` está bloqueado en esta máquina hasta el 2026-09-11 ~11:36 UTC** por
`minimumReleaseAge` de pnpm 12 (`better-auth@1.7.4` tiene menos de 24 h). Está documentado en
`docs/verifications.md` §6.7 y en `progress/current.md`. **La excepción `minimumReleaseAgeExclude` no
se reintroduce** y no se toca `pnpm-workspace.yaml` ni `.npmrc`.

Consecuencias para esta feature, y son reales:

1. **La fase RED no puede arrancar** hasta que el plazo se cumpla: exige el Nivel A completo y el gate
   no corre. Lo que sí corre es `node scripts/harness/verify.mjs --estructura`.
2. **No se puede instalar `pg-query-stream`.** Refuerza la decisión de §4.2: el keyset no es un plan B
   por el bloqueo, es la opción correcta —una dependencia menos— y de paso es la única viable hoy.
3. Todas las comprobaciones de este diseño sobre `exceljs` y sobre `@nestjs/core` se hicieron con
   `node` directo sobre `node_modules`, **no de memoria**.

### 6.8 Riesgo: el usuario edita columnas que el importador ignora

`externalReference` e `isActive` salen en el archivo y el importador **no las lee**. Quien corrija un
`isActive` en Excel y vuelva a subir no verá ningún error y tampoco ningún efecto. Mitigación
propuesta: decirlo en la descripción de Swagger del endpoint. La alternativa —hacer que el importador
las lea— **amplía el alcance de la feature y no está en `acceptance`**: es material para una feature
propia. → §9.

### 6.9 Riesgo: CORS y el nombre del archivo

`Content-Disposition` **no** está entre las cabeceras que CORS expone por omisión. Si el front descarga
con `fetch(..., { credentials: 'include' })`, **no puede leer el nombre de archivo** y guarda un blob
con nombre aleatorio. Se arregla con una línea en `main.ts`:

```ts
app.enableCors({ …, exposedHeaders: ['Content-Disposition'] });
```

Es aditivo y no afecta a ningún endpoint existente, pero `main.ts` está **excluido de la cobertura**
(`collectCoverageFrom`), así que **sólo se verifica en Nivel B** (B16). Si el front descarga con un
`<a href>` normal, no hace falta: el navegador lee la cabecera él mismo y la cookie de sesión viaja en
la navegación de primer nivel. **Lo decide `arancode-web`** → P5.

---

## 7. Alternativas descartadas

**A) `StreamableFile` de NestJS.** Es la forma canónica de devolver un archivo en Nest. **No sirve
aquí:** el valor devuelto pasa por el `ResponseInterceptor`, que lo mete en `resource`, y Nest lo
serializa como JSON. Usarlo obligaría a modificar el interceptor global — **D5 sobre los ~15
endpoints**, para resolver un caso. `@Res()` lo resuelve sin tocar nada compartido.

**B) Un decorador `@SinEnvoltorio()` + `Reflector` dentro del `ResponseInterceptor`.** Más explícito
que `@Res()`, y por eso tentador. Descartado: mete una **rama nueva en el camino de éxito de toda la
API** para un endpoint, y su modo de falla es el peor posible — un metadato mal puesto deja un endpoint
devolviendo su DTO desnudo, que el front lee como `undefined` sin ningún error. Con `@Res()` el
interceptor sencillamente no llega al socket, y eso ya está garantizado por NestJS, no por código
nuestro.

**C) Un libro de dos hojas SIN tocar el importador.** Es lo más barato… hasta que alguien sube ese
libro a `/import/synonyms`: el importador lee `worksheets[0]` y **da de alta las descripciones de los
11,306 aranceles como sinónimos**. Corrupción masiva y silenciosa. Descartado: la §4.5(b) cuesta diez
líneas y cierra el agujero.

**D) Dos descargas separadas (`kind=tariffs` y `kind=synonyms`), cada una de una sola hoja.** Es la
opción de **cero cambios al importador** y por eso sigue disponible como plan de repliegue si Kevin
veta tocar `tariff-import.service.ts`. Descartada como opción principal por dos motivos: (1) el
criterio dice *"el árbol completo o una rama, **con los sinónimos de cada arancel**"*, que se lee como
un archivo; (2) **no salva la feature de todas formas**, porque el defecto de la §4.5(a) —la
deduplicación por código en modo sinónimos— hunde la ida y vuelta con una hoja o con dos. Si hay que
tocar el importador igual, la segunda corrección es marginal.

**E) `queryBuilder.stream()` de TypeORM + instalar `pg-query-stream`.** Sería el streaming "de
verdad", fila a fila desde el cursor. Descartado: **D9** (dependencia nueva), hoy imposible de instalar
(§6.7), y **no hace falta** — el keyset sobre un índice UNIQUE deja la memoria acotada por el tamaño de
página, que es la garantía que pide el criterio 3.

**F) Generar el archivo completo en memoria con `libro.xlsx.writeBuffer()`** —lo que hace el importador
al leer, en espejo. Es cinco líneas. Descartado porque **viola el criterio 3 por construcción**: mete
los 11,306 aranceles y sus sinónimos, más el zip, en el heap del proceso, y con varios usuarios
exportando a la vez tumba la API. El criterio 3 existe justamente para prohibir esto.

---

## 8. Verificación (Definición de Hecho)

Ver `CHECKPOINTS.MD`. En concreto, para esta feature:

**Nivel A** — `pnpm run harness:verify` en `[OK]` (cuando el bloqueo de §6.7 se levante):

- Advertencias de deuda **iguales al baseline vigente de `docs/verifications.md` §4** — hoy **0**.
  Leerlo del documento, no de aquí.
- Cobertura **sobre el piso de `rules.cobertura_minima`** — hoy **80 / 80 / 71 / 62**
  (líneas/sentencias/funciones/ramas). Leerlo de `docs/verifications.md` §4 en el momento de cerrar,
  no de este diseño. La cobertura medida el 2026-09-11 fue 84.8 / 83.95 / 74.55 / 66.33: si esta
  feature deja **≥ 5 puntos de holgura en líneas**, el piso **sube en la misma pasada** (§4, el piso es
  un trinquete).
- `tsc --noEmit` sobre `src/` **y** `test/`, `eslint . --max-warnings=0`, `nest build`, jest al 100%.
- **Expectativa de cobertura:** `tariff-export.service.ts` es código nuevo con pruebas propias, así que
  debería empujar los números hacia arriba, no hacia abajo.

**Nivel B** — B11 a B16 de la §5, declarados en `progress/impl_exportacion_a_excel.md` con qué caso,
qué comando, contra qué base y el resultado. **Sin esa declaración el `reviewer` no aprueba**, aunque
el Nivel A esté verde.

**Cobertura de los criterios de `acceptance`:**

| Criterio | Nivel A | Nivel B |
|---|---|---|
| 1 — árbol completo o rama, con los sinónimos | T1–T5, T15, T16, T20, T21 | B12, B13, B15 |
| 2 — reimportable sin perder ni duplicar | T6–T10, T17–T19, T22–T29 | **B11** (es el criterio entero) |
| 3 — no carga los 11,306 en memoria | T11–T14 | **B14** |

---

## 9. Preguntas abiertas / decisiones a confirmar

1. **¿Exportar exige rol de administrador, o basta con sesión?** Propongo **administrador** (§2.3). El
   argumento en contra es real y está escrito: un usuario autenticado ya puede paginar el catálogo
   completo hoy. Es decisión de negocio.
2. **¿Se autoriza corregir `TariffImportService`** con las dos correcciones de §4.5 —dedupe por
   `(código, descripción)` en modo sinónimos, y selección de hoja por nombre con caída a la hoja 1—?
   **Sin la primera, el criterio 2 de `acceptance` es inalcanzable**, con este diseño o con cualquier
   otro. Nota aparte: la primera es un **defecto en producción hoy** —`/import/synonyms` conserva sólo
   el primer sinónimo de cada arancel— e independientemente de esta feature conviene saberlo.
3. **¿Se autoriza el endurecimiento del `HttpExceptionFilter`** (§4.4.3: no intentar escribir JSON con
   las cabeceras ya enviadas)? **Es D5**, toca `src/common/**` y aplica a todos los endpoints. Sin él
   la feature funciona; lo que se pierde es la red de seguridad, y la vuelve a necesitar cualquier
   endpoint que streamee en el futuro.
4. **¿Un archivo con dos hojas, o dos descargas separadas?** Propongo el de dos hojas (alternativa D
   de §7). Si se prefieren dos descargas, se cae el punto (b) de §4.5 pero **no** el (a).
5. **El reporte del reimportado sale ruidoso:** volver a subir la hoja `Sinonimos` sin cambios produce
   ~2,839 líneas de "rechazado: el arancel ya tiene ese sinonimo". No es un error —no duplica ni
   pierde—, pero entierra los rechazos de verdad. ¿Se agrega un contador `sinonimosSinCambio` separado
   de `rechazados`? Es un cambio al contrato de respuesta del importador (**D2**) y lo dejo fuera del
   alcance salvo que se pida.
6. **La fila `SIN-CODIGO-8685`:** se exporta y al reimportar vuelve como un rechazado (no se pierde de
   la base). ¿Se deja así hasta que se cierre la feature **#3**, o la exportación la omite con una
   nota? Propongo dejarla: omitirla escondería el problema.
7. **¿`externalReference` e `isActive` deberían ser editables desde el Excel?** Hoy el importador no
   las lee y salen en el archivo sólo como información (§6.8). Ampliar el importador para que las lea
   es una feature propia, no parte de ésta.
8. **Nombre del archivo y de las hojas** (P2, P4): propongo `Aranceles` / `Sinonimos` sin acento, y
   `arancode-completo-<fecha>.xlsx` / `arancode-rama-<codigo>-<fecha>.xlsx`. Una vez elegidos, los
   nombres de hoja **son contrato**: el importador pasa a buscarlos.
9. **¿Cómo descarga el front** (P5): `<a href>` o `fetch`? Decide si hace falta `exposedHeaders` en
   `main.ts` (§6.9). Hay que coordinarlo con la sesión de `arancode-web`.

---

**Esperando "go" del usuario para pasar a la fase RED del `implementer`.** La feature sigue `pending`;
este documento no cambia `feature_list.json` ni toca `src/`, `test/` ni `sql/`. Recuérdese que la fase
RED además **no puede arrancar hasta que se levante el bloqueo de pnpm** descrito en §6.7, porque exige
el Nivel A completo.
