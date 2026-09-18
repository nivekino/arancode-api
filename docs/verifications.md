# Verificación — el gate de dos niveles

> **Regla de oro:** el agente no dice "funciona", lo **demuestra**. Y `[OK]` no significa "probado":
> significa "el Nivel A pasó". Lo que el script no puede probar no se sustituye, se **declara**.

Este documento es la **única fuente de verdad** de: qué verifica el gate, qué **no** verifica, cuál es
la **línea base** de advertencias vigente, cuál es el **piso de cobertura**, y qué techos tiene el
toolchain. Los agentes y los slash commands **apuntan aquí y no repiten los números**.

---

## 1. Los dos niveles

### Nivel A — automático (`pnpm run harness:verify` → `[OK]`)

Ejecutable, determinista, corre en cualquier máquina con el Node de `.nvmrc` (y en CI,
`.github/workflows/gate.yml`). Es la puerta que **nunca** se salta.

```
pnpm run harness:verify        # Nivel A completo (estructura + build + typecheck + lint + jest + cobertura)
pnpm run harness:estructura    # solo estructura: rápido, no necesita node_modules
```

`--estructura` sirve para **iterar** sobre el andamiaje del harness. **No cierra una feature:** build,
typecheck, lint, pruebas y cobertura no se ejecutaron, así que el Nivel A queda incompleto y el propio
gate lo advierte.

#### El gate entiende la fase RED

En TDD la batería **debe** estar en rojo entre la fase RED y la fase GREEN. Un gate que solo supiera
decir "hay tests fallando → `[FAIL]`" sería inútil durante la mitad del ciclo, y un gate inútil se deja
de correr. Por eso, con la feature activa en estado `red`:

| `red_modo` | Qué espera el gate | Qué sigue siendo error |
|---|---|---|
| **`nuevo`** (por omisión) | Fallos de typecheck, lint y jest **solo** en los archivos `nivel: "A"` del `tdd_contract`, y **al menos uno**. La cobertura no se evalúa. | Cualquier fallo fuera de esos archivos; una batería completamente verde ("o el test no prueba nada, o el comportamiento ya existía"). |
| **`caracterizacion`** | Todo en verde (el código ya existe). El rojo vive en la *Evidencia RED*, demostrado por **mutación**. | Una evidencia que no describa la mutación (CHECK 3d). |

Fuera de `red` (`green`, `in_review`, sin feature activa) no hay tolerancia alguna.

### Nivel B — manual, contra PostgreSQL real (**declarado**, no opcional)

El Nivel A corre con **mocks**. En este proyecto hay seis cosas que por construcción no puede probar, y
las seis son justo donde está el riesgo:

| Qué | Por qué el Nivel A no lo alcanza |
|---|---|
| **El hash bcrypt con prefijo `2y`** | Los specs prueban que `normalizarPrefijoBcrypt` transforma la cadena y que bcrypt verifica el resultado. No prueban que **better-auth** llame a ese `verify` en su flujo de login real: eso depende de una opción de configuración que un refactor puede quitar sin romper ningún test. Es la prueba que dice si los 8 usuarios existentes pueden entrar. |
| **El ciclo de sesión completo** | La cookie, su renovación y su invalidación al cerrar sesión las maneja better-auth con su propio pool. Un mock de `getSession` no prueba que una cookie real sirva ni que deje de servir. |
| **Las columnas de better-auth** | La librería arma su SQL sola. Un `"emailVerified"` renombrado compila, pasa los 202 tests y **rompe el login**. Solo lo ve una consulta contra la base. |
| **El esquema y los índices** | `arancode_normalizar` y los índices GIN de trigramas los define el SQL, no las entidades. Si la función falta, la búsqueda devuelve resultados correctos con un recorrido completo de tabla — o ninguno. Ningún test unitario lo nota. |
| **El orden del middleware de `main.ts`** | Los specs instancian servicios y controladores, no la cadena de Express. Que el handler de better-auth vaya antes de `express.json()` solo se prueba con la app arriba. |
| **El contrato publicado en `/api/docs`** | Un esquema de zod que no se puede convertir a JSON Schema hace fallar el arranque al construir el documento, no al correr los tests. |

**Cómo se ejecuta:**

```
pnpm run test:e2e:docker                              # en un paso: levanta PostgreSQL 17 desechable, corre la e2e y lo borra
pnpm run test:e2e:docker -- --keep                    # igual, pero deja la base arriba para los casos manuales
pnpm run test:e2e                                     # la suite sola, contra el PostgreSQL que indiquen DB_*/AUTH_SECRET; se omite (skip) sin ellas
docker compose --profile app up -d --build --wait    # API + PostgreSQL, para los casos manuales
docker compose --profile app down -v                 # apaga y borra todo
```

La suite **siembra y borra sus propios datos** con el prefijo `e2e-arancode`, así que es determinista y
no depende de datos previos. La base de `compose.yaml` vive en **tmpfs** y muere con `down -v`.

⚠️ **Nunca se apunta el Nivel B a una base con los datos reales.** La suite hace `DELETE` acotados por
prefijo, pero el riesgo no vale la conveniencia: la base desechable nace vacía por construcción.

**Cómo se declara:** en `progress/impl_<name>.md`, sección *Prueba Nivel B* — qué caso, qué comando,
contra qué base, y el resultado (o el pendiente asignado a una persona). **Sin esa declaración el
reviewer no aprueba**, aunque el Nivel A esté en verde.

---

## 2. Catálogo de checks del Nivel A

| Check | Qué valida | Nivel |
|---|---|---|
| **1 — archivos base** | Existen los 27 archivos del andamiaje (harness + toolchain + `sql/001-esquema.sql` + `scripts/db/cargar.mjs`). Si falta uno, el gate no puede garantizar lo que promete. | `ERR` |
| **1b — toolset de subagentes** | Frontmatter de cada agente: prohíbe `Bash` (aquí el shell se llama `PowerShell`), exige los tools que el flujo de cada rol necesita, y **prohíbe** los que su rol no debe tener (`Edit` en `planner`, `reviewer` y `leader`). **La verificación más importante del harness: protege la capacidad de verificar.** | `ERR` |
| **2 — versión de Node** | Piso **24 LTS**. Por debajo → `ERR`: el toolchain declarado no soporta esa versión y nada de lo que reporte el gate es confiable. Parche menor al de `.nvmrc` → advertencia de **entorno** (no cuenta para el baseline). | `ERR` / `WARN` |
| **3 — `feature_list.json`** | Estados válidos, **una sola feature activa**, `red_modo` válido, y **reporta el conteo** por estado. | `ERR` |
| **3b — bandera `needs_design`** | Toda feature está clasificada; si es `true`, su motivo **cita el disparador** (`D1`…`D11`) y existe `progress/design_<name>.md` cuando ya salió de `pending`. | `ERR` + `WARN` |
| **3c — trazabilidad criterio ↔ test** | Desde `red`: cada criterio de `acceptance` tiene entrada en `tdd_contract`, y para Nivel A el **texto exacto del `it()` se busca en el archivo declarado**. | `ERR` |
| **3d — evidencia RED creíble** | Desde `red`, features `tdd: true`: `progress/impl_<name>.md` tiene una sección *Evidencia RED* que (a) contiene un fallo reconocible, (b) **menciona cada archivo** nivel A del contrato, y (c) en `caracterizacion` describe la **mutación**. | `ERR` |
| **3e — TDD obligatorio** | Toda feature tiene `tdd: true`. Única excepción: `rules.tdd_exentas_legacy` (lista explícita `{ id, motivo }`). | `ERR` |
| **4 — higiene de `src/` y `test/`** | Producción sin `console.log`/`console.debug`; `TODO`/`FIXME` informativos. Pruebas sin `.only(` (**error**) ni `xit`/`.skip(` (deuda). | `ERR` / `WARN` + `INFO` |
| **5 — build** | `pnpm run build` (`nest build`, solo producción). Debe pasar también en RED. | `ERR` |
| **5b — typecheck** | `tsc --noEmit` sobre `tsconfig.json` (src + specs) **y** `test/tsconfig.json` (e2e). Sin él, un e2e con error de tipos solo se descubre al correr el Nivel B. RED-aware. | `ERR` |
| **5c — lint** | `eslint . --max-warnings=0 --format json`, **sin `--fix`** (el gate verifica, no modifica). RED-aware. | `ERR` |
| **6 — pruebas** | `jest --coverage --json`: se leen los resultados por archivo para distinguir **dónde** falló cada test. RED-aware (ver §1). | `ERR` |
| **6b — cobertura mínima** | Compara `coverage/coverage-summary.json` contra `rules.cobertura_minima` (§4). Trinquete: si la holgura es ≥ 5 puntos, `INFO` para subir el piso. No se evalúa en `red` modo `nuevo`. | `ERR` / `INFO` |
| **7 — recordatorio Nivel B** | Línea informativa con lo que el script **no** valida. Evita que `[OK]` se lea como "probado". | `INFO` |
| **baseline** | Compara las advertencias de **deuda** contra §4. No suma a la cuenta: informa. | `WARN` |

### Advertencias de **deuda** vs. de **entorno**

El baseline cuenta **solo la deuda del proyecto**. Las advertencias de entorno o de estado de sesión
(parche de Node distinto al de `.nvmrc`, "sin feature activa", "modo `--estructura`") se marcan
`(entorno)` y **no cuentan**.

El motivo es concreto: si contaran, el baseline cambiaría solo por no tener una feature en curso, y un
baseline que se mueve por sí solo es un baseline que nadie lee.

---

## 3. Por qué el baseline vive en un solo lugar

En un harness hermano, `feature_list.json` y la documentación decían **9 advertencias**; los agentes y
el slash command seguían diciendo **6**, citando causas ya resueltas. Con ese número obsoleto el
`leader` se detiene diciendo *"algo nuevo se introdujo"* y el `reviewer` rechaza — **con el repo en
estado correcto**.

**Regla:** el baseline y el piso de cobertura viven en **§4 de este documento** y se reflejan en
`feature_list.json → rules.baseline_advertencias` y `rules.cobertura_minima`. Los agentes los **leen de
aquí**. La instrucción es explícita en las cuatro definiciones de rol: **no los cites de memoria.**

---

## 4. Línea base vigente

**Medida el 2026-09-18**, al pasar a `in_review` la feature #7 con su enfoque **redefinido** (*que el `dryRun` sea lo que se firma*).
El historico de abajo conserva cada medicion con su fecha y su motivo.

| | |
|---|---|
| **Advertencias de deuda** | **0** |
| **Errores** | 0 |
| **Advertencias de entorno** (no cuentan) | sin feature activa (según el momento del ciclo); parche de Node distinto al de `.nvmrc` |
| **Piso de cobertura** (`rules.cobertura_minima`) | líneas **85** · sentencias **84** · funciones **78** · ramas **67** |
| **Cobertura medida** | líneas **89.21** · sentencias **88.62** · funciones **82.77** · ramas **71.31** (327 pruebas en 23 suites) |
| **Vulnerabilidades de `pnpm audit`** | **0** (ver §6.2), verificado tras agregar `nodemailer` |

### Histórico de la línea base

| Fecha | Cobertura medida (líneas/sentencias/funciones/ramas) | Piso resultante | Motivo |
|---|---|---|---|
| 2026-09-10 | 84.42 / 83.67 / 75 / 66.23 | 80 / 80 / 71 / 62 | Base del producto (feature #1) |
| 2026-09-11 | 84.8 / 83.95 / 74.55 / 66.33 | 80 / 80 / 71 / 62 (sin cambio) | Alta de usuarios (feature #4). Holgura de 4.8 puntos en líneas: menor que los 5 que pide esta sección para subir el piso. |
| 2026-09-11 | 86.91 / 86.05 / 76.66 / 68.62 | **83 / 82 / 73 / 65** | Exportación a Excel (feature #6), fase GREEN. Holgura ≥ 5 puntos en las **cuatro** métricas (6.91 / 6.05 / 5.66 / 6.62): el trinquete sube en la misma pasada. `tariff-export.service.ts` nace con sus 19 pruebas propias y empuja los números hacia arriba. |
| 2026-09-11 | 86.91 / 86.05 / 76.66 / 68.62 | 83 / 82 / 73 / 65 (sin cambio) | Corrección del orden de rutas de importación (feature #6, vuelta acotada tras el Nivel B). La prueba nueva afirma sobre metadatos de rutas ya cubiertas, así que los porcentajes no se movieron: holgura 3.91 / 4.05 / 3.66 / 3.62, por debajo de los 5 puntos. **Ningún piso se bajó.** |
| 2026-09-17 | 88.46 / 87.85 / 79.9 / 70.56 | **84 / 84 / 76 / 67** | Limpieza de aranceles que son sinónimos (feature #2), fase GREEN. `tariff-synonym-cleanup.service.ts` nace con sus 29 pruebas propias y empuja los cuatro números hacia arriba: holgura 5.46 / 5.85 / 6.9 / 5.56, ≥ 5 puntos en las **cuatro** métricas, así que el trinquete sube en la misma pasada. |
| 2026-09-17 | 88.83 / 88.2 / 80.55 / 70.99 | 84 / 84 / 76 / 67 (sin cambio) | Limpieza de aranceles que son sinónimos (feature #2), vuelta de correcciones tras el rechazo del `reviewer`: tres pruebas nuevas (283 → 286) que cierran el camino de la restauración. Holgura 4.83 / 4.2 / 4.55 / 3.99, por debajo de los 5 puntos. **Ningún piso se bajó.** |
| 2026-09-17 | 89.05 / 88.45 / 82.4 / 70.7 | **85** / 84 / **78** / 67 | Restablecimiento de contraseña (feature #5), fase GREEN. 35 pruebas nuevas (286 → 321) y tres archivos nuevos con cobertura propia (`src/mail/**`, `src/auth/password-reset.ts`); además, extraer `opcionesDeAuth()` saca a `auth.config.ts` de su zona no cubierta, que es de donde viene el salto de **funciones** (80.55 → 82.4). Holgura 5.05 / 4.45 / 6.4 / 3.7: **sólo líneas y funciones llegan a los 5 puntos**, así que sólo esas dos suben. Sentencias y ramas se quedan donde estaban — **ningún piso se bajó**. Las ramas casi no se mueven porque las que aporta esta feature (el interruptor del correo, las tres reglas cruzadas) son pocas frente a las que siguen sin cubrir en `tariffs.service.ts` y en la limpieza de sinónimos. |
| 2026-09-18 | 89.1 / 88.51 / 82.47 / 70.8 | 85 / 84 / 78 / 67 (sin cambio) | Feature #7, **primer enfoque — DESCARTADO y revertido el mismo día**. Reportaba `synonymRowsToDelete` con una subconsulta sobre el estado previo; medido contra una copia del catálogo real, publicaba **0** mientras el `dryRun` borraba **106**. Se conserva el renglón porque la medición ocurrió, no porque el código siga en el repositorio. |
| 2026-09-18 | 89.21 / 88.62 / 82.77 / 71.31 | 85 / 84 / 78 / 67 (sin cambio) | Feature #7 **redefinida** (*que el `dryRun` sea lo que se firma*), fase GREEN. Se revirtieron los tres campos del enfoque anterior y sus cuatro pruebas, y entraron cinco `it()` nuevos (326 → 327 netas, en dos suites): la declaración del límite en Swagger y la confirmación que el servidor exige. Holgura 4.21 / 4.62 / 4.77 / 4.31: por debajo de los 5 puntos en las **cuatro** métricas. **Ningún piso se bajó.** |

### Qué queda sin cubrir, y por qué

El 16% de sentencias sin cubrir se concentra en piezas que el Nivel A no puede alcanzar de forma útil:

| Archivo | Motivo |
|---|---|
| `main.ts` | Excluido de la cobertura (`collectCoverageFrom`). Es el arranque: se prueba levantándolo, y eso es Nivel B. |
| `auth.config.ts` (parcial) | Construir la instancia de better-auth abre un pool de PostgreSQL. Lo cubierto es lo que se puede probar sin base: `normalizarPrefijoBcrypt` y el costo de bcrypt. El resto es Nivel B. |
| `dto/*.ts` | Son declaraciones de esquemas. Se ejercitan indirectamente por los pipes y los controladores; un test que solo importara el esquema subiría el número sin probar nada. |
| Ramas de escritura de `tariffs.service.ts` | `crear`, `actualizar` y `eliminar` corren dentro de `dataSource.transaction`. Mockear la transacción completa prueba el mock; el comportamiento real es Nivel B (casos B6 de la suite e2e). |
| Ramas de `tariff-synonym-cleanup.service.ts` que dependen de PostgreSQL | El Nivel A fija el **orden** de los pasos y la **aritmética** de los conteos con dobles. Lo que no puede cubrir —`ON DELETE CASCADE`, `SET NULL`, el `FOR UPDATE` y el `ROLLBACK` real— es Nivel B: casos B-C1 a B-C9 de `progress/impl_limpiar_aranceles_que_son_sinonimos.md`. **B-C1 a B-C7 y B-C9: EJECUTADOS** el 2026-09-18 contra una copia desechable del catálogo real (11,306 aranceles). **B-C8 sigue pendiente**: es la corrida sobre producción y exige la firma del ensayo. |
| `auth.config.ts` (menos que antes) | Desde la feature #5 la configuración entera se verifica con `opcionesDeAuth()`, que es pura. Lo que sigue fuera es `crearAuth` y `crearPoolDeAuth`: las dos abren un pool de PostgreSQL. Eso es Nivel B, y por construcción. |
| `src/mail/mail.module.ts` | Excluido de la cobertura como todos los `*.module.ts` (`collectCoverageFrom`). Lo que decide —qué transporte se construye y que se cierra al apagar— se prueba levantando la aplicación: Nivel B. |

### Cuando el conteo se mueve

- **Sube** → algo nuevo se introdujo. Investígalo **antes** de avanzar; no lo normalices subiendo el número.
- **Baja** → se resolvió deuda. **Actualiza §4 y `feature_list.json` en la misma pasada**, o el
  siguiente `leader` se detendrá con el repo correcto.
- **Cobertura con holgura ≥ 5 puntos** → sube el piso (`rules.cobertura_minima` y esta tabla). El piso
  es un **trinquete**: solo sube.

---

## 5. Bitácora de pruebas negativas

Un check que nunca se vio fallar no es un check: es una línea de código que se supone que funciona. Aquí
se registra cada verificación que se **rompió a propósito** para confirmar que detecta lo que promete.

| Qué se rompió | Qué debía pasar | Qué pasó | Fecha |
|---|---|---|---|
| `CORS_ORIGINS=localhost:5173` (sin `http://`) | Fallo al arrancar | **No falló**: `z.url()` acepta `localhost:5173` como URL válida (esquema `localhost:`, ruta opaca `5173`). Se endureció a `z.url({ protocol: /^https?$/, hostname: /.+/ })` y la prueba pasó a rojo→verde. | 2026-09-10 |
| Comparar un hash con prefijo `2y` con `bcrypt.compare` sin normalizar | Rechazo con la contraseña correcta | Confirmado: devuelve `false`, **no lanza**. Es la prueba negativa que justifica `normalizarPrefijoBcrypt`; quedó como caso permanente en `auth.config.spec.ts`. | 2026-09-10 |
| `PIÑA` por `normalizarTermino` | Se esperaba `piña` | Devuelve `pina`: el rango U+0300–U+036F también borra la tilde de la ñ. **Y es correcto**: el `unaccent` de PostgreSQL hace lo mismo, así que los dos lados coinciden — que es el único requisito. La prueba se corrigió para fijar el comportamiento real. | 2026-09-10 |
| `n as TariffLevel` en un bucle aritmético, con `eslint --fix` | El fix no debía tocar código necesario | **Lo borró** (`no-unnecessary-type-assertion`) y dejó el archivo sin compilar. Como el hook `PostToolUse` corre `--fix` en cada guardado, el tooling reintroducía el defecto. Se reescribió el bucle sobre una lista explícita de niveles. | 2026-09-10 |
| Pegar un hash bcrypt real de la base en un spec | — | Se detectó al escribir la prueba: es la credencial de una persona y quedaría en el historial de git. El fixture se genera en cada corrida. | 2026-09-10 |
| **Primera ejecución del Nivel B** contra PostgreSQL real | Que pasara: el esquema estaba verificado por tipos | **Falló en `sql/002`**: `text search dictionary "unaccent" does not exist ... during inlining`. `CREATE INDEX` evalúa la expresión con el `search_path` reducido a `pg_catalog` (protección contra secuestro de `search_path`), así que `'unaccent'::regdictionary` sin calificar no resuelve — pese a que `SELECT arancode_normalizar('PIÑA')` sí funciona en una sesión normal. Se calificó a `public.unaccent` y se fijó `WITH SCHEMA public` en las extensiones. | 2026-09-10 |
| **Primera ejecución del Nivel B**, segundo intento | Que pasara | **Falló al cargar la suite**: `Cannot find module 'express'`. Es una dependencia **fantasma** — `express` se usa en `main.ts` (`express.json()`) y en cinco archivos más, pero solo estaba declarada como `@types/express`; resolvía por el `node_modules` plano de npm. El `node_modules` aislado de pnpm dejó de resolverla, y el mismo fallo habría ocurrido al arrancar `dist/main.js`. Se declaró `express: ^5.2.1`. | 2026-09-10 |
| `pnpm.overrides` movido a `package.json` (donde estaba con npm) | Que los overrides siguieran aplicándose | **Dejaron de aplicarse en silencio**: pnpm 12 ya no lee el campo `pnpm` de `package.json`, solo advierte. La auditoría habría vuelto a 8 avisos con la instalación en verde. Viven en `pnpm-workspace.yaml`; verificado con `pnpm why multer` → 2.3.0. | 2026-09-10 |
| El **pool de better-auth**, buscando quien lo cierra | Que alguien lo cerrara | **Nadie**: vivía dentro de `crearAuth()` y no había referencia. La suite e2e terminaba con *"Jest did not exit one second after the test run"* — el mismo defecto visto desde las pruebas. En un contenedor, `docker stop` dejaba conexiones colgadas hasta que expiran. Ahora es el proveedor `AUTH_POOL`, `AuthModule` lo cierra en `onModuleDestroy`, y `main.ts` llama a `enableShutdownHooks()` para que corra también con una señal del sistema. | 2026-09-10 |
| **Construir la imagen** con el `Dockerfile` sobre pnpm | Que construyera | **`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`** sobre `catalogs`: no copiaba `pnpm-workspace.yaml`, donde viven los `overrides` y el `catalog` al que apunta `"typescript": "catalog:"`. Se agregó al `COPY`. | 2026-09-10 |
| **`debug: true` y `logger: true` en el transporte SMTP** (lo que justifica T3 de la feature #5) | Que el correo del destinatario apareciera en la salida | **Confirmado, y peor de lo esperado.** Contra un receptor SMTP mínimo levantado en `127.0.0.1` —nada salió de la máquina—, nodemailer escribió **42 líneas** a la consola, entre ellas `DEBUG [...] C: RCPT TO:<persona@example.test>`: la dirección completa, en claro, en stdout — que en un contenedor es un log. Con `logger: false, debug: false` restaurados: **0 líneas** y ninguna coincidencia. Por eso los dos valores se declaran por escrito en `opcionesDeTransporte` aunque ya sean los de omisión, y por eso T3 los fija. | 2026-09-17 |
| **El informe de la feature #7, contra el catálogo real** | Que reportara cuántas filas de `synonyms` se van a borrar | **Reportó 0 donde el `dryRun` reporta 106.** No era un error de SQL: la subconsulta era correcta para la pregunta que hacía, y la pregunta estaba mal. Se midió aislando un candidato —**0 colisiones**— contra los 158 juntos —**106**—, con **68 destinos para 158 candidatos** y hasta **13 candidatos por destino**: las colisiones **las crea el propio lote al avanzar**, porque cada candidato inserta su término en el destino y el siguiente choca contra lo que el anterior puso. Ninguna consulta sobre el estado previo puede predecirlo. Publicar `synonymRowsToDelete: 0` habría hecho que alguien firmara *"no se borra nada"* justo cuando se borran 106: **peor que no tener el campo**. Se revirtió el enfoque y el servidor pasó a **exigir la confirmación del `dryRun`**. Ni el Nivel A ni la revisión de código podían verlo. | 2026-09-18 |
| **La restauracion de un lote de limpieza contra PostgreSQL real** (B-C3, en CI) | Que los conteos volvieran exactamente a `counts.before` | **Fallo con 23503 en `fk_synonyms_tariff`.** Causa medida instrumentando el servicio: `repoTariff.insert({ id, ... })` **no conserva el id** — sobre una columna `@PrimaryGeneratedColumn` TypeORM descarta el valor y deja que la secuencia asigne otro. Restaurando el arancel `6`, la fila quedaba con `id 7`; devolver sus sinonimos a `6` violaba la llave foranea. El 23503 era solo el sintoma: el daño de fondo es que la vuelta atras dejaba una **copia con otra identidad**, no la fila original. Ningun mock puede verlo, porque es comportamiento del ORM contra el motor. Se paso a `INSERT` explicito. | 2026-09-18 |
| **La recreacion del sinonimo borrado por colision**, buscando el mismo defecto donde nadie miraba | — | **Tenia el defecto identico y latente**: mismo `insert({ id, ... })`, y B-C3 no lo recorre porque solo ocurre cuando el termino choca con `uq_synonyms_tariff_desc`. Se corrigio a la vez y se agrego **B-C5**, que fuerza el choque y afirma que el sinonimo vuelve **con su id original**. | 2026-09-18 |
| **`docker compose --profile app`** tras la feature #5 | Que la API arrancara | **El contenedor salio con codigo 1.** El servicio `app` corre con `NODE_ENV=production` por omision, y en production `env.validation.ts` exige `MAIL_HOST` (*"sin correo no hay restablecimiento"*). El servicio no definia ninguna variable `MAIL_*`. La regla es correcta y el smoke tambien: chocaron porque nadie los miro juntos, y el Nivel A no puede verlo porque solo se manifiesta levantando la imagen como produccion. Se le dio al servicio su bloque `MAIL_*` apuntando a `mailpit`. | 2026-09-18 |
| **El smoke de `compose --profile app`**, el mismo que afirma CI | 401 en un endpoint protegido sin sesión | **500 `Database schema mismatch`**: la base de `compose` usa tmpfs y nadie le aplicaba el esquema. El healthcheck solo comprueba que se pueda **consultar**, no que existan las tablas, así que los dos contenedores se veían *healthy* con la base vacía — y el job `docker-smoke` habría fallado en el primer push. El DDL se monta ahora en `/docker-entrypoint-initdb.d`. | 2026-09-10 |

---

## 6. Techos del toolchain

### 6.1 Node

Piso **24 LTS** (`.nvmrc` = 24.21.0, `engines >= 24.15.0`, `.npmrc` con `engine-strict`). Lo verifica el
CHECK 2 como **error**, no como advertencia: por debajo, `pnpm install --frozen-lockfile` rechaza la instalación y
`require(esm)` —que es cómo este repo CommonJS consume `@nestjs/*` y `better-auth`— no está disponible.

Node 26 entra a LTS el **2026-10-28**. El piso se mueve actualizando `.nvmrc`, `engines`, el
`NODE_MIN` de `verify.mjs` y la imagen del `Dockerfile` **en la misma pasada**.

### 6.2 TypeScript: 6.0.x, y el techo lo pone el linter

`typescript: ~6.0.3`. **TypeScript 7.0.2 ya existe** y no se puede usar:

| Paquete | Peer declarado |
|---|---|
| `typescript-eslint` 8.70.0 | `typescript >=4.8.4 <6.1.0` |
| `ts-jest` 29.4.12 | `typescript >=4.3 <7` |

Subir el compilador deja al linter sin parser y a Jest sin transformador. **Condición para subir:** que
typescript-eslint publique una versión que declare `<7.1.0` **y** ts-jest una que declare `<8`.

Lo mismo con `lib`: solo `ES2024`, sin las entradas `ESNext.*`. Bajo TypeScript 6, `ESNext.Iterator` se
expande a `es2025.iterator` y typescript-eslint 8 no conoce ese valor: falla con *"Invalid value for lib
provided"* en **todos** los archivos.

### 6.3 `overrides` de `pnpm-workspace.yaml` — son lo que mantiene la auditoría en 0

```yaml
catalog:
  typescript: ~6.0.3
overrides:
  multer: ^2.3.0
  uuid: ^11.1.0
  '@nestjs/cli>typescript': 'catalog:'
```

⚠️ **Viven en `pnpm-workspace.yaml`, no en `package.json`.** pnpm 12 **ya no lee** el campo `pnpm` de
`package.json`: lo ignora con una advertencia que se pierde entre el ruido de la instalación. Si estas
claves se mueven ahí, la instalación sigue en verde y **los tres overrides dejan de aplicarse**, así que
la auditoría vuelve a 8 avisos sin que nada falle. Verificado con `pnpm why multer` → 2.3.0.

- **`multer`**: `@nestjs/platform-express` 12.0.1 lo fija en **2.2.0 exacto**, que arrastra **6
  advisories altos** de denegación de servicio (nombres de campo malformados, fuga de descriptores en
  subidas abortadas, salto del límite de tamaño). pnpm no puede corregirlo solo por el pin. Como este
  proyecto **sí recibe archivos** (la importación de Excel es multer), el override no es higiene: es el
  camino del código que se usa. Verificado: `pnpm ls multer` → 2.3.0, y las 6 altas desaparecen.
- **`uuid`**: `exceljs` 4.4.0 depende de `uuid ^8.3.0`, con un advisory moderado. exceljs solo usa
  `v4()` en un archivo (formato condicional), y uuid 11 mantiene la interoperabilidad con CommonJS.
  Verificado tras el override: exceljs escribe y lee un `.xlsx` correctamente.

**Si se quita un override, la auditoría deja de estar en 0.** Al subir `@nestjs/platform-express` o
`exceljs`, comprueba si el pin desapareció antes de quitarlo.

### 6.4 `nestjs-zod` no se usa

Declara `peerDependencies: { "@nestjs/common": "^10.0.0 || ^11.0.0" }` y este repo corre NestJS 12.
Forzarlo sería depender de que su integración siga funcionando por accidente. Lo que aporta y aquí se
necesita son las treinta líneas de `src/common/pipes/zod-validation.pipe.ts` más el conversor de
`src/common/swagger/zod-swagger.ts`.

### 6.5 `nest-winston` no se usa

Su peer declarado es `@nestjs/common ^5..^11`. El logger es un `WinstonLoggerService` propio en
`src/common/logger/`.

### 6.6 `SchemaObject` de `@nestjs/swagger` no es importable

Vive en `@nestjs/swagger/dist/interfaces/open-api-spec.interface`, y el mapa `exports` del paquete (v12)
solo publica `.` y `./plugin`: la ruta profunda no resuelve y `import` falla con TS2307. El tipo se
**deriva** de la firma de `ApiBody`, con un `Extract` porque `ApiBodyOptions` es una unión.

### 6.7 pnpm: dos decisiones que no las toma la herramienta

El gestor es **pnpm**, fijado en `packageManager` de `package.json` (única fuente; el `Dockerfile` y
CI lo toman de ahí vía corepack y `pnpm/action-setup`). Dos cosas se deciden a mano en
`pnpm-workspace.yaml`, y las dos fallan **en silencio** si se toca sin entenderlas:

| Clave | Qué decide | Qué pasa si se equivoca |
|---|---|---|
| `overrides` | Las versiones forzadas de §6.3 | La auditoría vuelve a 8 avisos, en verde |
| `allowBuilds` | Qué paquete puede ejecutar código al instalarse | `bcrypt` sin construir: instala bien y **el login falla en ejecución** |

**`allowBuilds` es una lista de decisiones, no un trámite.** pnpm 10+ no ejecuta scripts de instalación
salvo que el paquete esté ahí con `true`. No se resuelve con `pnpm approve-builds` aceptando todo:
`@scarf/scarf` (que entra por `swagger-ui-dist` ← `@nestjs/swagger`) está en **`false` a propósito**,
porque su script de instalación manda telemetría a un tercero. Swagger funciona igual sin él, y el
smoke de `/api/docs` en CI lo comprueba.

De paso, comprobado en el mismo sentido: `better-auth` trae `@better-auth/telemetry`, y **está
apagada**. Se activa solo con la variable `BETTER_AUTH_TELEMETRY` o con `telemetry.enabled` en las
opciones, y `src/auth/auth.config.ts` no pone ninguna de las dos. Si alguna vez aparece esa variable en
un `.env`, es un envío de datos a un tercero que nadie pidió.

**`minimumReleaseAgeExclude` ya no existe, y así debe quedarse.** pnpm rechaza paquetes publicados
hace menos de 24 h, porque una versión recién salida es el blanco preferido de un ataque a la cadena de
suministro. El árbol se instaló el **2026-09-10**, el mismo día en que salieron `better-auth` 1.7.4 y
`zod` 4.6.1, así que pnpm escribió excepciones para esas versiones. El bloque era temporal por diseño y
se **borró el 2026-09-10** de los dos `pnpm-workspace.yaml`. Si vuelve a aparecer, es porque alguien
instaló una versión recién publicada: la excepción se justifica con evidencia (atestación de procedencia
SLSA v1 y firmas del registro, como en su momento), no por prisa, y se borra en cuanto pase el plazo.

---

## 7. Hooks y CI

`.claude/settings.json`:

- **`PostToolUse`** (`Edit|Write|MultiEdit`) → `scripts/harness/check-changed.mjs`:
  - `.ts` de `src/`/`test/` o `.mjs` de `scripts/` → `eslint --fix` de ese archivo, **no bloqueante**.
    ⚠️ Ver §5: este fix ha borrado código necesario. La verificación dura es el CHECK 5c.
  - `.claude/agents/*.md` o `feature_list.json` → **gate estructural, bloqueante** (exit 2).
- **`SessionEnd`** → `harness:verify` completo.

`.github/workflows/gate.yml` corre tres trabajos independientes: `nivel-a` (el gate), `nivel-b-e2e` (la
suite e2e contra un PostgreSQL 17 efímero del runner) y `docker-smoke` (construye la imagen y comprueba
`GET /api/`, `/api/docs` y el 401 sin sesión).
