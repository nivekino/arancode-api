# Bitácora — features cerradas y mantenimientos del harness

Archivo **append-only**. Se escribe al cerrar una feature, moviendo aquí el resumen de
`progress/current.md`. Sirve para no re-litigar decisiones ya tomadas.

---

## 2026-09-18 — Feature #7: `el_informe_revela_los_sinonimos_que_se_borraran` → `done`

Nacio de ejecutar el Nivel B contra una copia del catalogo real, y su historia es el mejor argumento
que tiene este repositorio a favor de esa puerta.

### El hallazgo

El informe que una persona **firma** antes de mover 158 aranceles no decia que la operacion **borra
filas de `synonyms`**. En el catalogo real son **106 de 172**: el 62% de los sinonimos propios.

### El primer intento estaba bien escrito y mal planteado

Se implemento un campo calculado con una subconsulta sobre el estado previo. El Nivel A quedo en
verde, el codigo hacia exactamente lo que decia, y una revision de codigo no habria objetado nada.
Contra el catalogo real reporto **0** donde el `dryRun` reporta **106**.

La medicion que lo explico: **un candidato aislado no produce ninguna colision**; los 158 juntos
producen 106. Hay **68 destinos para 158 candidatos** y hasta **13 candidatos por destino**, asi que
**las colisiones las crea el propio lote al avanzar** — cada candidato inserta su termino en el
destino y mueve ahi sus sinonimos, y el siguiente choca contra lo que el anterior acaba de poner.

**Ninguna consulta sobre el estado previo puede predecirlo.** Y publicar `synonymRowsToDelete: 0`
habria hecho que alguien firmara *"no se borra nada"* justo cuando se borran 106: peor que no tener
el campo.

### Lo que se construyo en su lugar

Kevin eligio **"el dryRun es lo que se firma"**, y se hizo cumplir por codigo en vez de por
procedimiento escrito:

- Los tres campos engañosos **se revirtieron por completo**.
- El informe **declara su limite** —en el esquema de zod y en Swagger— con el porque y los numeros
  medidos.
- `apply` con `dryRun: false` **exige** `confirmed: { synonymRowsToDelete, tariffsToRemove }`, y
  `afirmarConfirmacion()` compara **dentro de la misma transaccion** contra lo MEDIDO —no contra lo
  que el llamador mando, que seria teatro— y lanza `ConflictException` **sin COMMIT** si no cuadra.

Protege ademas un caso real: entre revisar el informe y aplicar, alguien pudo capturar un sinonimo
que cambia el numero.

### La verificacion, contra el catalogo real

| Paso | Resultado |
|---|---|
| `dryRun` | 158 aplicables, **106 filas por borrar** |
| Confirmacion **equivocada** (`0`) | **409 sin COMMIT**; base intacta y **cero** registros de lote |
| Confirmacion **correcta** (`106`) | 200, aplicado |
| `rollback` | 106 recreados, 66 reasignados, conteos exactos de vuelta |

**La confirmacion que el servidor rechaza es exactamente la que habria producido el enfoque
descartado.** Si ese campo se hubiera publicado, la operacion se habria aplicado borrando 106 filas
con una firma que decia 0.

**327/327** pruebas en 23 suites; cobertura 89.21 / 88.62 / 82.77 / 71.31 sobre el piso 85/84/78/67 —
holgura por debajo de 5 puntos, el trinquete no sube. `node scripts/e2e-docker.mjs` → **21/21**, con
B-C3, B-C4 y B-C5 actualizados al contrato nuevo y **B-C9** nuevo.

### Correcciones del leader tras el veredicto

Cinco hallazgos de documentacion del `reviewer`, todos atendidos: la etiqueta **B-C6 chocaba** con la
de la feature #2 y se renumero a **B-C9**; se quito el "PENDIENTE" que contradecia al Nivel B ya
ejecutado; se renumero un encabezado duplicado; se registro la medicion en la bitacora de pruebas
negativas; y se corrigio la linea que aun declaraba los ocho casos pendientes.

Se dejo escrito ademas un matiz que el `reviewer` señalo con razon: de los dos numeros confirmados,
**el que de verdad protege es `synonymRowsToDelete`**. `tariffsToRemove` es tautologico frente a una
guarda que ya existe, y se conserva por legibilidad, **no** se le atribuye una proteccion que no da.

---

## 2026-09-17 — Feature #5: `restablecimiento_de_contrasena` → `done`

better-auth ya traia el flujo completo (`requestPasswordReset`, `resetPassword`, y la tabla
`auth_verification` en el esquema); lo unico que faltaba era el `sendResetPassword`. Se implemento con
**SMTP generico via `nodemailer`**, elegido por Kevin para no atar el producto a un proveedor. Ciclo
TDD completo con la **puerta humana autorizada de forma explicita**: *"avanzar de corrido"*.

Documento: `progress/impl_restablecimiento_de_contrasena.md`. Diseno:
`progress/design_restablecimiento_de_contrasena.md`. Veredicto: **APROBADO** en la primera vuelta,
`progress/review_restablecimiento_de_contrasena.md`.

### La decision de arquitectura: NO se construyo fachada de NestJS

El patron de la feature #4 habria sido envolver el flujo en `/api/password-reset`. Se descarto con
tres motivos verificados en el codigo: saltaria el limite de 3 peticiones/60 s que better-auth ya
aplica, arriesgaria su proteccion contra enumeracion de usuarios, y **meteria el token en el
`HttpExceptionFilter`**, que registra metodo y URL. Quedo un candado que escanea los controladores y
falla si alguien agrega una ruta de restablecimiento a NestJS.

### El criterio 3 —"ni el token ni el correo en ningun log"— y sus ocho canales

El hallazgo que justifico el inventario: **`runInBackgroundOrAwait` de better-auth hace
`console.error("Failed to run background task:", e)` con el objeto de error completo**, y los errores
de nodemailer traen la direccion en `message`, `rejected` y `envelope`. Las defensas son un
`MailService` que sanea el error dejando solo `code` y `responseCode`, `logger:false`/`debug:false` en
el transporte, y un adaptador de logger que descarta los `...args`.

Se registro ademas una **prueba negativa ejecutada** (`docs/verifications.md` §5): con `debug: true`,
nodemailer volco **42 lineas con `RCPT TO:<...>`**; con los valores correctos, 0. El canal se
demostro abierto antes de taparlo.

El `reviewer` verifico el canal 4 **leyendo la libreria**, no su descripcion, busco un noveno canal
por su cuenta en los 16 sitios de log de `src/` y no lo encontro, y confirmo que el unico
`eslint-disable` del repositorio (`preserve-caught-error`) es legitimo: adjuntar `cause` devolveria el
correo al log.

### Lo que NO cambio, a proposito

`requireEmailVerification` sigue en **`false`**, con candado: `emailVerified` es `DEFAULT false`, asi
que encenderlo dejaria fuera a los 8 usuarios existentes. Y `password.hash`/`verify` con bcrypt `2y`
mas `normalizarPrefijoBcrypt` quedaron **textualmente intactos** tras extraer `opcionesDeAuth()` — es
el punto exacto donde se rompe el inicio de sesion, y el sintoma seria *"contrasena incorrecta"*, no
un error.

**321/321** pruebas en 23 suites (286 antes). Cobertura 89.05 / 88.45 / 82.4 / 70.7; trinquete subido
a **85 / 84 / 78 / 67** (solo lineas y funciones alcanzaron los 5 puntos de holgura; ningun piso
bajo). `pnpm audit` en 0 ya con nodemailer.

### Correcciones del leader tras el veredicto

Tres observaciones menores del `reviewer` se atendieron al cerrar: el `href` del correo ahora **escapa
el HTML** (un `&` crudo en un atributo es marcado invalido y hay clientes que parten el enlace ahi;
el cuerpo de texto plano sigue sin escapar, que es lo correcto), con su prueba; `compose.yaml` publica
Mailpit con **`MAILPIT_SMTP_PORT` propia** en vez de reutilizar `MAIL_PORT` —la que dice a que puerto
se CONECTA la aplicacion, no cual se publica—; y se corrigio una referencia cruzada del diseno.

### El alcance real de este `done`

Igual que en la #2, la puerta del Nivel B se cumple por la **segunda via** de `CHECKPOINTS.MD`
—*"o quedo asignado a una persona"*—: **B17-B23 declarados y asignados a Kevin**, ninguno ejecutado y
**ninguno simulado**. No hay `.env`, ni base, ni SMTP en esta maquina. Mailpit quedo en `compose.yaml`
bajo el perfil `mail` precisamente para que sean reproducibles cuando se corran.

⚠️ **Dependencia entre repositorios, sin resolver:** `arancode-web` **no tiene** la pantalla de
"olvide mi contrasena". Hasta que exista la ruta a la que apunta `PASSWORD_RESET_URL`, el enlace del
correo lleva a un 404. Esta especificado en la §11 del documento de implementacion, incluido que esa
pagina debe borrar el token de la barra de direcciones con `history.replaceState` y no cargar
recursos de terceros.

---

## 2026-09-17 — Feature #2: `limpiar_aranceles_que_son_sinonimos` → `done`

Las **158 relaciones nivel 5 → nivel 5** de `tariffs` son textos de sinónimo capturados como
aranceles: un arancel no puede ser padre de otro de su mismo nivel. La feature entrega el informe que
los enumera, la operación transaccional que los mueve a `synonyms` y el respaldo que la deshace.
Ciclo TDD completo (RED y GREEN) en una sola pasada, con la **puerta humana autorizada de forma
explícita**: Kevin eligió *"avanzar de corrido"* tras preguntársele de forma directa el 2026-09-17.

Documento de la feature: `progress/impl_limpiar_aranceles_que_son_sinonimos.md`. Diseño:
`progress/design_limpiar_aranceles_que_son_sinonimos.md`.

### Lo que se construyó

- `GET /api/tariffs/synonym-candidates` — el informe. **Lectura pura**: no abre transacción y no
  llama a `save`, `update` ni `delete`, y hay una prueba que lo fija. Trae por renglón el padre, el
  código y la descripción, más la evidencia para decidir (`dai`, `externalReference`,
  `ownSynonymCount`, `ownChildrenCount`, `duplicateOnParent`, `codeExtendsParent`) y su cubo.
- `POST …/apply` — la operación, todo o nada, dentro de **una** transacción, con `dryRun: true` por
  omisión. Revalida con bloqueo, respalda, recuelga hijos, reasigna sinónimos, inserta el término,
  borra y **afirma los invariantes de conteo antes del `COMMIT`**.
- `POST …/rollback` — deshace un lote desde su respaldo, con el **id original** del arancel.
- Dos tablas nuevas en `sql/001-esquema.sql` (`synonym_cleanup_batches`, `synonym_cleanup_items`),
  con `CREATE TABLE IF NOT EXISTS` para no romper la reejecutabilidad. Se aplican con
  `pnpm run db:cargar -- --solo-esquema`; `synchronize` sigue apagado.

### Las decisiones que sostienen el diseño

1. **Cuál es el arancel real es una decisión de NEGOCIO (D11).** El endpoint recibe la lista aprobada
   y no recalcula nada; `suggestedTargetId` viaja etiquetado como sugerencia.
2. **El orden de los pasos es el contrato.** `fk_synonyms_tariff` es `ON DELETE CASCADE` y
   `fk_tariffs_parent` es `ON DELETE SET NULL`: reasignar va **antes** de borrar, o los términos
   desaparecen en silencio y el lote termina en verde.
3. **La colisión se comprueba antes, no se atrapa después.** En PostgreSQL un `23505` aborta la
   transacción entera. Se espeja `TariffImportService.importarSinonimos`, comparando la descripción
   **cruda**: deduplicar con `normalizarTermino()` borraría términos que la base considera distintos.
4. **El respaldo vive en la misma transacción que el cambio.** O existen los dos, o ninguno.

Preguntas del usuario resueltas: rutas confirmadas, restauración como endpoint, `is_active` heredado,
`created_by` = administrador que aplica, cubo C con DAI fuera de alcance, conteos de respaldo en
`cargar.mjs`, lotes conservados indefinidamente.

### Verificación Nivel A

```
eslint . --max-warnings=0     limpio (72 archivos)
tsc --noEmit (src y test)     0 errores
nest build                    correcto
jest                          283/283 en 20 suites  (+36 pruebas)
cobertura                     88.46 / 87.85 / 79.9 / 70.56
piso de cobertura             83/82/73/65 -> 84/84/76/67 (trinquete, subido en la misma pasada)
advertencias de deuda         0 == baseline 0
```

### Por qué queda en `in_review` y no en `done`

**El Nivel B no ocurrió y no se simuló.** En esta máquina no hay `.env`, no existe
`sql/salida/003-datos.sql` y no hay una base de arancode: no se puede ver ni mover una sola de las 158
filas. Los ocho casos **B-C1 … B-C8** quedan declarados como **pendientes** en el documento de la
feature, y las tres pruebas e2e (B-C1, B-C3, B-C4) están escritas y corren con
`pnpm run test:e2e:docker` contra el PostgreSQL desechable, nunca contra los datos reales.

Además siguen **abiertas dos preguntas de negocio** que bloquean el Nivel B: **P3** (quién firma el
informe: hace falta autoridad de negocio sobre el catálogo, no sólo un administrador técnico) y **P9**
(si existe una copia accesible de `sql/salida/003-datos.sql`; sin datos no hay B-C1, y sin B-C1 no hay
informe que firmar).

### Desenlace: dos vueltas de revisión

El `reviewer` **RECHAZÓ** la primera vuelta, y el hallazgo justificó la puerta por sí solo: **la
restauración perdía filas de `synonyms` en silencio**. Cuando un término chocaba con el
`uq_synonyms_tariff_desc` del arancel destino, la limpieza borraba el sinónimo propio; al revertir, se
intentaba un `update` sobre una fila que ya no existía —cero filas afectadas— y **se contaba como
restaurada de todos modos**. Los conteos no volvían a `counts.before`: la operación prometía ser
reversible y no lo era, justo en el caso más probable. El dato para recrearla estaba en el `snapshot`,
sin usarse, y ninguna prueba cubría ese camino.

Se corrigió de raíz —recreación desde el `snapshot` con `createdBy` incluido, invariantes afirmados
contra `lote.counts.before` dentro de la transacción, y el DTO separando `recreatedSynonyms` de
`reassignedSynonyms`— más tres hallazgos menores. La **segunda vuelta quedó APROBADA**, con el
`reviewer` revirtiendo él mismo las tres correcciones para comprobar que caían exactamente las tres
pruebas nuevas y ninguna otra, y confirmando el archivo restaurado por hash.

**286/286** pruebas en 20 suites; cobertura 88.83 / 88.2 / 80.55 / 70.99 contra el piso 84 / 84 / 76 /
67. La holgura quedó por debajo de 5 puntos, así que el trinquete **no** subió.

### El alcance real de este `done`

La puerta del Nivel B se cumple por la **segunda vía** de `CHECKPOINTS.MD` —*"o quedó asignado a una
persona"*—, con los ocho casos B-C1 … B-C8 declarados y asignados a Kevin. **No por ejecución.**

⚠️ **Ninguna de las 158 filas reales ha sido tocada, ni leída.** No hay `.env`, no existe
`sql/salida/003-datos.sql` y no hay base de arancode en esta máquina. La limpieza **no está hecha:
está lista para hacerse**, y el orden de ejecución sin saltarse un paso está en la §11 del documento
de implementación.

---

## 2026-09-16 — Feature #6: `exportacion_a_excel` → `done`

Hoy sólo se importaba. Exportar cierra el ciclo del catálogo: quien lo mantiene corrige en Excel y
vuelve a subir. `GET /api/tariffs/export` entrega un libro con dos hojas —`Aranceles` y `Sinonimos`—
del árbol completo o de una rama, escrito en streaming con `WorkbookWriter` y paginado por keyset.

### Las cuatro decisiones de negocio (Kevin, 2026-09-10)

1. **Exportar exige rol de administrador.** El contraargumento quedó escrito en el diseño §2.3: un
   usuario con sesión ya puede paginar el catálogo completo. Pesó que el archivo es el catálogo entero
   en un objeto portable.
2. **Se autorizaron dos correcciones al importador**, sin las cuales el criterio 2 era inalcanzable
   con cualquier diseño.
3. **Se autorizó la guarda de `headersSent` en `HttpExceptionFilter`** (toca `src/common/**`, D5).
4. **Un solo libro con dos hojas**, y no dos descargas.

Valores por omisión confirmados: se exporta `SIN-CODIGO-8685` tal cual —omitirla escondería la feature
#3—; `externalReference` e `isActive` salen sólo como información; no se tocó el contrato de respuesta
del importador.

### Tres defectos preexistentes que esta feature destapó

Ninguno lo introdujo la exportación; los tres se vieron porque exportar es lo primero que **produce**
un archivo completo y lo vuelve a meter por la puerta de entrada.

1. **`POST /api/tariffs/import/synonyms` nunca había sido alcanzable.** `@Post(':id/synonyms')` se
   declaraba antes y capturaba la petición con `:id = 'import'`; el `@Body(ZodValidationPipe)` de
   `agregarSinonimo` la rechazaba con un 400 de mensaje en arreglo. Lo destapó **B11**, y se confirmó
   por ejecución leyendo `resource.errors`. Es la misma clase de error que los comentarios de
   `@Get('search')` y `@Get('export')` ya documentaban para las rutas de lectura, que en las de
   escritura nadie había aplicado. Se corrigió con su prueba: **T30**, que afirma sobre los metadatos
   reales de las rutas.
2. **La deduplicación por código se aplicaba también al importar sinónimos.** Un archivo de sinónimos
   repite el código una vez por término, así que el endpoint **conservaba sólo el primero de cada
   arancel** y rechazaba el resto. La restricción real de la base es `UNIQUE (tariff_id, description)`.
3. **Un error a media escritura era un `.xlsx` truncado con HTTP 200.** Con las cabeceras ya enviadas,
   el filtro intentaba `response.json()` y reventaba por dentro. Excel abre ese archivo con menos filas
   y nadie se entera.

### Verificación

**Nivel A — `pnpm run harness:verify` en `[OK]` el 2026-09-16.** 247/247 pruebas en 19 suites,
cobertura 86.91 / 86.05 / 76.66 / 68.62, baseline **0 == 0**. El **piso subió** de 80/80/71/62 a
**83/82/73/65** (trinquete: había holgura ≥ 5 puntos en las cuatro métricas al cerrar la fase GREEN).

**Nivel B — B11 a B14 EJECUTADAS el 2026-09-11.** `node scripts/e2e-docker.mjs` da **16/16** contra
PostgreSQL 17 desechable; la primera corrida dio 15/16 y ésa fue la que destapó el defecto 1. **B14**
mide el criterio 3 con los 11,306 aranceles reales: con `--max-old-space-size=64` el árbol completo
sale en 697,555 bytes y 693 ms con un pico de **+4.1 MB de montón**, contra los **+51.5 MB** que cuesta
materializar el mismo libro. El archivo relee con `exceljs` exactamente 11,306 + 2,839 filas, las
mismas que la base.

**B15 y B16 siguen PENDIENTES y no se declaran cumplidas.** B15 (que el `.xlsx` abra en Excel sin aviso
de archivo dañado) no es ejecutable en esta máquina: no hay Excel ni LibreOffice instalados. B16 (que
el front reciba el nombre del archivo) depende de cómo descargue `arancode-web` y hay que coordinarlo
con esa sesión.

### El entorno, que costó la mitad del tiempo

Entre el 2026-09-10 y el 2026-09-11 **`pnpm run <script>` estuvo bloqueado**: pnpm 12 valida el
lockfile contra sus políticas de cadena de suministro **antes de correr cualquier script**, y rechazaba
`better-auth@1.7.4` por `minimumReleaseAge`. No es sólo un `install` limpio en CI — deja el árbol local
sin `build`, sin `test` y sin `lint`, con un error que habla del *lockfile* y se lee como corrupción.

**No se reintrodujo `minimumReleaseAgeExclude`** (`docs/verifications.md` §6.7 lo prohíbe) ni se
parcheó `scripts/harness/verify.mjs`. Las fases RED y GREEN se verificaron invocando los binarios
directo —que es exactamente lo que hacen los scripts de `package.json`— y el **Nivel A no se declaró
cumplido** hasta correr el gate de verdad, cinco días después. El e2e sí era alcanzable desde el primer
día, porque `scripts/e2e-docker.mjs` usa `process.execPath` y sólo necesita Docker para PostgreSQL.

### Pendientes que deja abiertos

- **H1:** no hay ningún caso ejecutado de `POST /api/tariffs/:id/synonyms` con un id real, ni en Nivel
  A ni en Nivel B. El riesgo hoy es nulo, pero es **la misma clase de vacío** que mantuvo
  `/import/synonyms` inalcanzable sin que nadie lo notara.
- **O4:** un libro cuya única hoja sea `Sinonimos` subido a `/api/tariffs/import` cae a
  `worksheets[0]` e importa sinónimos como aranceles. Es la caída hacia atrás autorizada —conserva la
  compatibilidad con los archivos de una sola hoja—, así que es limitación conocida, no defecto nuevo.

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
