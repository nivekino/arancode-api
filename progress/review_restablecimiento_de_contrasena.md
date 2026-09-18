# Revisión — feature #5 `restablecimiento_de_contrasena`

**Veredicto: APROBADO.** Revisor independiente, 2026-09-17. Revisión adversarial: cada afirmación del
`implementer` se verificó ejecutando el gate, leyendo el código de producción, leyendo las pruebas una
por una y leyendo el código de `better-auth` y de `nodemailer` en `node_modules/`.

---

## 1. Nivel A — `pnpm run harness:verify`

Corrido por el revisor, aislado (ninguna salida de `vite`/`vitest` en marcha). Salida literal (cola):

```
==> CHECK 1 - Archivos base del harness
[OK] Los 25 archivos base existen.
==> CHECK 1b - Toolset de los subagentes
[OK] Toolsets revisados: 4 agente(s).
==> CHECK 2 - Version de Node
==> CHECK 3 - feature_list.json
[OK] 6 feature(s) con estado valido (done=4, blocked=1, in_review=1).
[OK] Feature activa: #5 restablecimiento_de_contrasena [in_review].
==> CHECK 3b - Bandera needs_design
[OK] Todas las features estan clasificadas con needs_design.
==> CHECK 3c - Trazabilidad criterio <-> test
[OK] Criterios con contrato: 19 en Nivel A (verificados en disco), 1 en Nivel B, 0 sin cobertura.
==> CHECK 3d - Evidencia RED
[OK] 4 feature(s) tdd:true revisada(s).
==> CHECK 3e - TDD obligatorio
[OK] Todas las features son tdd:true (exentas legacy declaradas: 1).
==> CHECK 4 - Higiene de src/ y test/
[OK] 51 archivo(s) .ts de produccion sin codigo de depuracion.
[OK] 24 archivo(s) de prueba sin .only ni tests deshabilitados.
==> CHECK 5 - Compilacion (pnpm run build)
[OK] Build correcto.
==> CHECK 5b - Typecheck (tsc --noEmit: tsconfig.json + test/tsconfig.json)
[OK] Typecheck sin errores fuera de la fase RED.
==> CHECK 5c - Lint (eslint . --max-warnings=0)
[OK] Lint limpio en 80 archivo(s) (0 errores, 0 advertencias).
==> CHECK 6 - Pruebas unitarias (jest --coverage)
Test Suites: 23 passed, 23 total
Tests:       321 passed, 321 total
[OK] Pruebas en verde: 321/321 tests, 0 suite(s) rota(s).
==> CHECK 6b - Cobertura minima
[OK] Cobertura sobre el minimo: lineas 89.05%, sentencias 88.45%, funciones 82.4%, ramas 70.7%.

[INFO] TODO/FIXME en src/ (1): src/config/env.validation.ts:4. Deben citar su contexto.
[INFO] Nivel B (NO lo prueba este script): ...
[WARN] (entorno) Node 24.20.0: cumple la linea 24 LTS pero .nvmrc acuerda 24.21.0.

[BASELINE] 0 advertencias de deuda == baseline 0.

[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.

[exited with code 0]
```

- **Advertencias de deuda: 0**, igual al baseline vigente leído de
  [`docs/verifications.md`](../docs/verifications.md) §4 (**0**). Ninguna advertencia nueva.
- La única advertencia es **de entorno** (parche de Node) y §4 la declara como tal: no cuenta.
- No fue una corrida con `--estructura`: build, typecheck, lint, jest y cobertura se ejecutaron.

### Trinquete de cobertura — verificado

| Métrica | Piso anterior | Medida | Holgura | Piso nuevo | ¿Correcto? |
|---|---|---|---|---|---|
| Líneas | 84 | 89.05 | **5.05** | **85** | Sí: ≥ 5 → sube |
| Sentencias | 84 | 88.45 | 4.45 | 84 | Sí: < 5 → no sube, **no baja** |
| Funciones | 76 | 82.4 | **6.4** | **78** | Sí: ≥ 5 → sube |
| Ramas | 67 | 70.7 | 3.7 | 67 | Sí: < 5 → no sube, **no baja** |

El criterio se aplicó bien y **ningún piso bajó**. Los valores coinciden en los dos lugares:
`feature_list.json` → `rules.cobertura_minima = {85, 84, 78, 67}` y `docs/verifications.md` §4 (tabla
vigente + fila del histórico del 2026-09-17). La caída de 0.29 puntos en ramas está explicada en las
dos fuentes y sigue 3.7 puntos sobre el piso.

---

## 2. Disciplina TDD

### Evidencia RED — presente y **creíble en el fondo**, no sólo en la forma

`red_modo: nuevo`. La §3.1 de `progress/impl_restablecimiento_de_contrasena.md` trae la salida literal
de Jest con `Test Suites: 5 failed, 18 passed, 23 total` / `Tests: 14 failed, 287 passed, 301 total`, y
la §3.2 la de `tsc --noEmit` con `TS2305`, `TS2307`, `TS2353` y `TS2339`.

**La aritmética cuadra**, y es lo que la hace creíble:

- Antes de la feature: **286** pruebas (fila del 2026-09-17 de §4).
- En RED, tres suites **no cargan** (`Cannot find module`), así que sus 20 pruebas (T1–T5 = 5,
  T6–T9 = 4, T10–T18 + A4 + A5 = 11) **no se cuentan**: 286 + 15 = **301 total**. ✔
- Fallan 7 de `auth.config.spec.ts` + 7 de `env.validation.spec.ts` = **14 failed**; pasa T30
  (`fuera de produccion arranca sin el bloque de correo`, guarda de regresión declarada como nacida en
  verde): 286 + 1 = **287 passed**. ✔
- En GREEN: 286 + 35 = **321**, que es lo que el gate mide hoy. ✔

Lo que falla es **el criterio**, no otra cosa: los módulos no existían y `opcionesDeAuth` no estaba
exportada. Los cinco archivos de la batería aparecen nombrados.

### Trazabilidad — verificada literalmente

Script propio sobre `feature_list.json` + disco: **los 35 `it()` de Nivel A del `tdd_contract` existen
con su texto exacto en el archivo declarado; 0 faltantes.** El contrato tiene 42 entradas (24 del
criterio 1, 4 del criterio 2, 14 del criterio 3); **ningún criterio queda en `pendiente`**.

### Los tests prueban resultado

Revisados uno por uno. No hay `it()` que sólo compruebe que la llamada no truena. Los `expect` afirman
el valor concreto (`toEqual` sobre objetos armados, `resolves.toBe(true)`, `toHaveBeenCalledWith`,
`not.stringContaining`). Mocks **tipados** (`jest.fn((mensaje: MensajeDeCorreo) => …)`,
`TransporteDeCorreo`, `LoggerService`): **sin `any`, sin `as jest.Mock`**, sin
`jest/no-conditional-expect` apagado.

### `eslint-disable`

**Uno solo en todo `src/` y `test/`**: `src/auth/password-reset.ts:141`,
`// eslint-disable-next-line preserve-caught-error -- ...`, con el motivo escrito al lado y ampliado en
el bloque de comentario inmediatamente anterior (líneas 133–140).

**Juicio: legítimo, y la regla no estaba señalando un problema real — estaba señalando lo contrario.**
Comprobado:

- `preserve-caught-error` es regla **activa** (`error`) vía `js.configs.recommended` de ESLint 10.10.0
  (verificado cargando `@eslint/js`). No es una regla inventada ni muerta: con
  `reportUnusedDisableDirectives` por omisión y `--max-warnings=0`, una directiva inútil habría dejado
  el lint en rojo.
- **No** es `no-unsafe-*`, `no-explicit-any` ni `jest/no-conditional-expect`, así que cae dentro de la
  excepción que `CHECKPOINTS.MD` admite.
- El motivo es correcto en el fondo: adjuntar `cause` devolvería al log exactamente la dirección que el
  criterio 3 saca de ahí, porque `runInBackgroundOrAwait` pasa el objeto **completo** al logger y
  `JSON`/`console` recorren `cause`. El diagnóstico no se pierde: el `code` ya quedó registrado en la
  línea 130.

---

## 3. Criterio 3 — los ocho canales, verificados uno por uno

No se aceptó que la prueba **exista**: se leyó que **afirme lo que dice afirmar**.

| Canal | Prueba | ¿Afirma lo que dice? |
|---|---|---|
| **1** nuestro `sendResetPassword` | T14/T15/T16 (`src/auth/password-reset.spec.ts:150,161,175`) | **Sí.** El doble del logger **aplana a texto** todo lo que reciba (incl. propiedades no enumerables del `Error`, `password-reset.spec.ts:34-42`) y se afirma `registrado.length > 0` **antes** de negar: no pasa por vacío |
| **2** volcado SMTP | T3 (`src/mail/mail.config.spec.ts:69`) | **Sí.** `toEqual({logger:false, debug:false})` sobre lo que devuelve `opcionesDeTransporte`, y el código los declara explícitos (`src/mail/mail.config.ts:65-66`) |
| **3** error de nodemailer | T8/T9/T7 (`src/mail/mail.service.spec.ts:126,141,110`) | **Sí, y con el fixture duro.** `fallaDeSmtp()` (`mail.service.spec.ts:48-59`) trae la dirección en `message`, `rejected` **y** `envelope` a la vez. T9 impide que "sanear" degenere en "cegar" |
| **4** `runInBackgroundOrAwait` | T17 (`password-reset.spec.ts:194`) + T25 | **Sí, con dos barreras, y las dos verificadas contra la librería.** Ver abajo |
| **5** logger de better-auth | T25 (`src/auth/auth.config.spec.ts:299`) | **Sí.** `expect(registrado).toEqual(['Failed to run background task:'])` — igualdad exacta: el argumento extra no llegó |
| **6** `HttpExceptionFilter` | A4 (`password-reset.spec.ts:252`) | **Sí.** Escanea en disco los `*.controller.ts` y exige lista vacía. Confirmado a mano: los cuatro controladores no declaran ninguna ruta de restablecimiento |
| **7** URL del front | T12 + A5 (`password-reset.spec.ts:117,232`) | **Sí.** T12 afirma `parametros: ['token']` (igualdad exacta de las llaves) y que ni el correo ni el `id` aparecen; A5 prohíbe `<img`, `background:` y `url(` en el HTML |
| **8** `validateEnv` | T29 (`src/config/env.validation.spec.ts:171`) | **Sí.** Afirma las dos mitades: que el mensaje **nombra** `MAIL_PASSWORD` y que **no contiene** su valor |

### El canal 4, en detalle (es el que el encargo pedía mirar con lupa)

Leí `better-auth` en disco y la cadena se sostiene:

1. `node_modules/better-auth/dist/context/create-context.mjs:215-225` —
   `runInBackgroundOrAwait` hace `logger.error("Failed to run background task:", e)` con el objeto
   completo. Confirmado.
2. Ese `logger` es `createLogger(options.logger)` (misma línea 58 del archivo). En
   `@better-auth/core@1.7.4 .../env/logger.mjs:60-70`: **cuando hay `options.log`, la librería
   NO llama a `console.*`**; llama a `options.log(level, message, ...args)`. Es decir, el adaptador de
   `src/auth/auth.config.ts:77-92` **sí intercepta este canal**, y al descartar los `...args` el objeto
   de error nunca sale. Verificado en el código de la librería, no en la documentación.
3. Y la primera barrera también está: `MailService.enviar` lanza `ErrorDeCorreo` con **sólo** `code` y
   `responseCode` (`src/mail/mail.service.ts:42-50, 99-103`), y `crearSendResetPassword` ni siquiera
   deja pasar ése: lanza un `Error` plano sin `cause` (`password-reset.ts:142`).

**Sobre la pregunta concreta del encargo** (¿la prueba demuestra que ni la dirección ni el token salen
cuando nodemailer falla con un error que los trae en `message`, `rejected` y `envelope`?): **sí, entre
las dos pruebas del par, y es lo correcto porque son dos barreras distintas.** T8
(`mail.service.spec.ts:126`) usa el fixture con **los tres campos** y demuestra que `MailService` los
corta; T17 (`password-reset.spec.ts:194`) usa un error con `message` + `rejected` y demuestra que, aun
si un error crudo llegara hasta `crearSendResetPassword`, lo que se propaga sigue limpio. La
serialización de la afirmación (`JSON.stringify(valor, Object.getOwnPropertyNames(valor))`) recorre
`message`, `stack` y **toda** propiedad propia, incluida `cause` si alguien la añadiera mañana: la
prueba caería. *Observación menor #1 abajo.*

### Búsqueda de un noveno canal — hecha, sin hallazgo

`grep` sobre todo `src/` de `logger.{log,error,warn,debug,verbose,fatal}` y `console.*` fuera de los
specs: **16 sitios en total**, todos inspeccionados. Ninguno serializa un error ni un objeto de
usuario. Revisados además:

- `src/common/logger/winston-logger.service.ts:83-116` — `escribir()` **nunca** serializa un objeto
  arbitrario: `normalizarMensaje` reduce un `Error` a `message` y sólo adjunta `context`/`stack`
  cuando son `string`. El adaptador de better-auth lo llama con **un solo** argumento, así que no se
  adjunta metadato alguno.
- `src/common/filters/http-exception.filter.ts:59` — registra `método + URL + status + mensaje
  interno`. Es el canal 6, y está cerrado por construcción: `src/main.ts:108` monta
  `app.use('/api/auth', toNodeHandler(auth))` **antes** de los parsers y del enrutador de NestJS
  (paso 3 de 5), así que estas rutas no llegan nunca al filtro.
- `src/common/logger/winston.config.ts` — no cambió; los dos `DailyRotateFile` siguen igual.

**No encontré un noveno canal.** El inventario de ocho está completo para este repositorio.

### Datos reales en archivos de prueba — verificado por grep

Barrido de direcciones en **todo** `src/` y `test/`: `no-reply@example.test` (4),
`persona@example.test` (3) —los de esta feature—, y `ana@ejemplo.mx`, `a@b.com`, `x@y.com`,
`persona@example.com`, `johndoe@example.com`, todos inventados y **preexistentes** de features
anteriores. Token literal: sólo `tok-de-prueba`. Los únicos hashes pegados son
`$2b$10$abcdefghijklmnopqrstuv` y su gemelo `2a` (`auth.config.spec.ts:46,51`) — evidentemente falsos;
el hash `2y` real de T24 **se genera en cada corrida** (`hashConPrefijo2y`, líneas 26-29). Ni un
correo, ni un hash, ni un secreto real en `src/`, `test/`, `docs/`, `README.md`, `.env.example` ni
`compose.yaml`.

---

## 4. Reglas de negocio — comprobadas en el código, no en la prueba

| Regla | Dónde se verificó | Estado |
|---|---|---|
| `requireEmailVerification` sigue en `false` | `src/auth/auth.config.ts:136` (código) + T22 (`auth.config.spec.ts:250`) | **OK** |
| `password.hash`/`verify` con bcrypt y `normalizarPrefijoBcrypt` intactos tras extraer `opcionesDeAuth()` | `src/auth/auth.config.ts:174-188` — `hash` usa `bcrypt.hash(password, BCRYPT_SALT_ROUNDS)` y `verify` usa `bcrypt.compare(password, normalizarPrefijoBcrypt(hash))`, **textualmente igual** a antes del refactor; T24 (`auth.config.spec.ts:279`) lo ejercita de punta a punta con un hash `2y` generado en la corrida y `resolves.toBe(true)` | **OK** |
| bcrypt costo 10 en un solo lugar | `auth.config.ts:20` (`BCRYPT_SALT_ROUNDS`), única definición | **OK** |
| No se construyó la fachada de NestJS del §7.1 | `find src -name "*.controller.ts"` → los cuatro de siempre (`app`, `searches`, `tariffs`, `users`). Ningún módulo, controlador, DTO ni `ZodValidationPipe` nuevo | **OK** |
| Ningún secreto con valor por omisión | `src/config/env.validation.ts:91-125`: `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASSWORD`, `MAIL_FROM` y `PASSWORD_RESET_URL` son `.optional()` **sin `.default()`**. Los únicos con valor por omisión son `MAIL_SECURE` (false) y el TTL (30), que no son secretos | **OK** |
| `MAIL_*` obligatorio en `production`, opcional fuera | `env.validation.ts:162-164` (regla 3) exige `MAIL_HOST` en `production`, y la regla 1 (147-151) arrastra `MAIL_PORT`, `MAIL_FROM` y `PASSWORD_RESET_URL`. T26 y T30 lo fijan por los dos lados | **OK** |
| Columnas camelCase de `auth_*` sin renombrar; esquema sin tocar | `git diff sql/001-esquema.sql` no contiene ninguna línea con `mail`, `verification` ni `reset`: lo modificado ahí es de la feature #2. Esta feature **no toca el esquema** | **OK** |
| Todo endpoint de escritura con `@Roles(UserRole.Admin)` | No hay endpoint nuevo | **N/A** |
| `disableSignUp: true` intacto | `auth.config.ts:129` | **OK** |
| `compose.yaml`: Mailpit bajo perfil propio | `compose.yaml:94-95` → `mailpit: profiles: [mail]`. `db` no tiene perfil, `app` tiene `[app]`: **`docker compose up` sin perfil NO levanta Mailpit** | **OK** |

---

## 5. Las dos desviaciones declaradas — juzgadas

### D1 — no se instaló `@types/nodemailer`: **desviación válida, verificada**

No se aceptó la explicación; se comprobó en disco:

- `node_modules/nodemailer/` es la **10.0.10** y trae `dist/cjs/nodemailer.d.ts` y decenas de `.d.ts`
  más. Su raíz exporta `SMTPTransportOptions`, `SMTPSentMessageInfo`, `NodemailerError` y `ErrorCode`
  (líneas 90 y 97 de `nodemailer.d.ts`), y `SendMailOptions`. Los tipos propios **existen de verdad**.
- `@types/nodemailer` **no** está instalado y `types` de `tsconfig.json` no se tocó (acoplamiento #15).
- El typecheck pasa (CHECK 5b) y el lint `strictTypeChecked` pasa con `--max-warnings=0`: **no hay
  `any` implícito**. `NodemailerError` declara todos sus campos como opcionales y bien tipados
  (`code?: string`, `responseCode?: number`, `rejected?: string[]`, …), así que el tipado **no es
  pobre**.
- **No se tapó con aserciones:** en todo el código nuevo hay **una sola** (`src/mail/mail.service.ts:60`,
  `error as NodemailerError`), y es una restricción de `Error` a su subtipo cuyos campos son todos
  opcionales — no afirma que nada esté presente, y el consumidor maneja `undefined`
  (`mail.service.ts:101`). *Observación menor #2 abajo.*

### D2 — B17–B23 declarados en el documento en vez de un bloque e2e: **razonable, y aceptado**

No es evitar código verificable, por tres motivos comprobables:

1. `test/app.e2e-spec.ts` **no** contiene ningún bloque de restablecimiento (grep: 0 coincidencias de
   `B17`…`B23`, `restablec`, `password-reset`, `request-password`). No hay nada disfrazado.
2. El precedente invocado es real: la feature #6 dejó sus B11–B15 en su documento de implementación, y
   ese veredicto ya está cerrado.
3. `CHECKPOINTS.MD` §Nivel B admite explícitamente *"o quedó asignado a una persona"*, y aquí el caso,
   el comando (`pnpm run test:e2e`), la base (la de `compose.yaml`, tmpfs, nunca la real), las
   variables de la corrida y el responsable están escritos (§10 del documento).
4. Lo que sí se hizo fue **quitar el obstáculo**: Mailpit bajo perfil, para que B17–B21 sean
   reproducibles el día que haya entorno. Eso es más útil que un bloque e2e que nadie podría correr.

---

## 6. Hallazgos por criterio

| Criterio | Qué lo cubre | Estado |
|---|---|---|
| **1** — pide el restablecimiento y recibe un enlace con vigencia limitada | Nivel A: T1, T2, T4, T5, T6, T10, T11, T13, T18, T19, T20, T21, T22, T24, T26, T27, T28, T30, A1, A2, A3 (21 pruebas). Nivel B: **B17**, **B19**, **B23** | **OK.** La vigencia se declara explícita (`resetPasswordTokenExpiresIn = TTL × 60`, `auth.config.ts:164`) y la librería la hace cumplir: `consumeVerificationValue` borra la fila y devuelve `null` si expiró (verificado en `better-auth/dist/db/internal-adapter.mjs:780-830`) |
| **2** — el enlace usado deja de servir | Nivel A: T12, T23. Nivel B: **B18**, **B20** | **OK, y bien clasificado.** El "un solo uso" lo impone `internalAdapter.consumeVerificationValue` (`password.mjs:157`), que lee y borra; `revokeSessionsOnPasswordReset` existe de verdad como opción (`password.mjs:171` y `@better-auth/core .../init-options.d.mts:755`). **No se simuló con un mock**: se declaró como B18 |
| **3** — ni el token ni el correo aparecen en ningún log | Nivel A: los ocho canales de la tabla §3 (14 pruebas). Nivel B: **B21**, **B22** | **OK.** Ocho canales verificados uno por uno; no encontré un noveno |

---

## 7. Nivel B — declarado

**Sí, y correctamente.** `progress/impl_restablecimiento_de_contrasena.md` §10 declara **B17–B23** con
caso, comando (`pnpm run test:e2e` + `docker compose --profile mail up -d --wait mailpit`), entorno
(variables de la corrida, Mailpit en `localhost:1025` sin autenticación, base desechable de
`compose.yaml` en tmpfs) y **responsable: Kevin Martínez (`kevinmm@kata-software.com`)**, todos en
estado **PENDIENTE**.

**Ninguno está simulado con un mock ni disfrazado de Nivel A.** Lo verifiqué de las dos direcciones:
las siete entradas `nivel: "B"` del `tdd_contract` apuntan a
`progress/impl_restablecimiento_de_contrasena.md` (no a un `*.spec.ts`), y ningún `it()` de Nivel A
pretende cubrir lo que sólo PostgreSQL o SMTP pueden demostrar. El documento lo dice en voz alta:
*"Ninguno de estos casos se ejecutó, y ninguno se simuló."* Es lo correcto.

Advertencia acertada y respetada: **nunca contra la base con los 11,306 aranceles y los 8 usuarios
reales**; B22 es consulta de sólo lectura y prohíbe volcar los correos a ningún archivo del repo.

---

## 8. Bitácora de pruebas negativas (§5 de `docs/verifications.md`)

Entrada nueva del **2026-09-17**: `debug: true` y `logger: true` en el transporte SMTP, contra un
receptor mínimo en `127.0.0.1` — **42 líneas** a consola, entre ellas
`DEBUG [...] C: RCPT TO:<persona@example.test>`; con los valores restaurados, **0 líneas**.

**Bien registrada y creíble.** Está en la tabla con sus cuatro columnas (qué se rompió / qué debía
pasar / qué pasó / fecha), nombra la prueba que justifica (**T3**), y lo que describe coincide
exactamente con el comportamiento documentado de nodemailer y con el código que quedó
(`mail.config.ts:65-66`, con el porqué escrito al lado). El detalle de que nada salió de la máquina y
la dirección usada (`@example.test`, inventada) son coherentes con el resto de la feature.

---

## 9. Higiene, arquitectura y apego al diseño

- **Higiene:** CHECK 4 en verde — 0 `console.log`, 0 `.only`, 0 tests deshabilitados. El único
  TODO/FIXME (`env.validation.ts:4`) es preexistente y cita su contexto.
- **Arquitectura:** `src/mail/` con `mail.module.ts`, `mail.service.ts`, `mail.config.ts` y
  `mail.tokens.ts`; DI nativa (`@Module`, `@Injectable`, `@Inject` con tokens propios). El módulo
  **no** es `@Global()` y `AuthModule` lo importa explícitamente. `MailModule` cierra el transporte en
  `onModuleDestroy` — la lección del pool de better-auth, aplicada.
- **Formato de respuesta / entidad fuera de la API:** no hay controlador nuevo, así que no hay doble
  envoltura posible; el contrato nativo de better-auth quedó documentado en Swagger (`main.ts:29-34`)
  y en el `README.md`, que es donde `arancode-web` lo va a buscar.
- **TypeORM 1.x:** no se agregó ningún `update`/`delete`.
- **Apego al diseño:** misma batería (T1–T30 completos), mismos contratos, mismos acoplamientos
  atendidos (§12 del documento). Las **seis** desviaciones están documentadas con su motivo
  (§7); ninguna es silenciosa y **ninguna toca contratos** (ni rutas, ni llaves de DTO, ni nombres de
  columna, ni nombres de variables de entorno). Las cinco pruebas añadidas sobre las 30 del diseño
  (A1–A5) suman candados, no los quitan.
- **PENDIENTES del diseño:** P2–P5 resueltos con prueba; P1, P-C y P7/B22 siguen marcados como
  abiertos y justificados, no dados por buenos.
- **Puerta humana:** declarada como autorización explícita y por adelantado de Kevin el 2026-09-17
  (*"avanzar de corrido"*), con la batería igualmente escrita antes del código y pegada en rojo. Es la
  excepción prevista, no una omisión del proceso.

---

## 10. Observaciones menores (**no bloquean**, para la siguiente vuelta)

1. **`src/auth/password-reset.spec.ts:196-198` (T17).** El fixture lleva la dirección en `message` y
   en `rejected`, pero **no** en `envelope`. La cobertura de los tres campos vive en
   `src/mail/mail.service.spec.ts:48-59` (T8), que es donde de verdad corresponde, así que el canal
   queda cerrado; aun así, añadir `envelope` al fixture de T17 costaría una línea y cerraría también
   la segunda barrera con el caso completo.
2. **`src/mail/mail.service.ts:60`** — `error as NodemailerError` es la única aserción del código
   nuevo. Es sólida (todos los campos del tipo son opcionales y el consumidor maneja `undefined`),
   pero un `type guard` (`'code' in error`) la evitaría del todo.
3. **`src/auth/password-reset.spec.ts:246`** — el comentario afirma que "el token viaja **siempre** en
   el cuerpo". `better-auth` también lo acepta por query string
   (`dist/api/routes/password.mjs:149`, `ctx.body.token || ctx.query?.token`). **El canal 6 sigue
   cerrado** —esas rutas no pasan por el enrutador de NestJS— pero la frase es más fuerte de lo que el
   código de la librería sostiene, y conviene matizarla para que nadie la use mañana como garantía.
4. **`src/auth/password-reset.ts:74`** — `href="${enlace}"` se interpola sin escapar HTML. Hoy es
   inocuo (`URL.toString()` codifica comillas y el token es alfanumérico), pero si algún día
   `PASSWORD_RESET_URL` llevara parámetros propios, el `&` sin escapar sería HTML inválido.
5. **`compose.yaml:103`** — Mailpit publica `'${MAIL_PORT:-1025}:1025'`, es decir reutiliza
   `MAIL_PORT` (la variable que apunta al relevo de la **aplicación**) para el puerto del **host**.
   Funciona en el caso previsto y sólo aplica bajo `--profile mail`, pero es una variable haciendo dos
   trabajos; una `MAILPIT_SMTP_PORT` propia sería más clara, como ya se hizo con `MAILPIT_UI_PORT`.
6. **`progress/design_restablecimiento_de_contrasena.md` §4.4, canal 5** cita "T24" donde el test es
   **T25**. El documento de implementación ya usa el número correcto; es una errata del diseño.
7. **`src/mail/mail.config.ts:27`** — `hayCorreoConfigurado` recibe `EnvironmentVariables` completo
   mientras que `opcionesDeTransporte` recibe el `Pick`. Asimetría inofensiva; el `Pick` bastaría para
   las dos.

---

## 11. Veredicto

# **APROBADO**

Motivo: el Nivel A cierra en `[OK]` con 321/321, 0 advertencias de deuda contra un baseline leído del
documento, y cobertura sobre un piso que subió donde correspondía y no bajó en ninguna métrica. La
evidencia RED es literal y **aritméticamente consistente** con las cuentas de antes y después. La
trazabilidad es real: los 35 `it()` de Nivel A existen con su texto exacto y **prueban resultado**, con
mocks tipados y sin `any`. El corazón de la feature —el criterio 3— resiste la revisión canal por
canal, incluido el canal 4, cuya defensa verifiqué en el código de `better-auth` y no en su
descripción. El único `eslint-disable` es legítimo, motivado y fuera de la lista prohibida. Las reglas
de negocio siguen en pie: `requireEmailVerification` en `false`, bcrypt costo 10 con
`normalizarPrefijoBcrypt` intacto tras el refactor, esquema sin tocar, ningún secreto con valor por
omisión y ninguna fachada construida. Las dos desviaciones declaradas se comprobaron en disco y las dos
se sostienen. El Nivel B está declarado con caso, comando, entorno y responsable, y **ningún caso de
Nivel B se simuló con un mock ni se disfrazó de Nivel A** — que era el motivo de rechazo inmediato.

Busqué con la mentalidad del rechazo de la feature #2 —el defecto que el Nivel A no ve— y el candidato
más probable aquí era el canal 4: un error de nodemailer llegando entero a un `console.error` fuera de
Winston. Está cerrado por partida doble, y las dos barreras están probadas. **No encontré ningún
hallazgo bloqueante.** Las siete observaciones del §10 son mejoras, no defectos.

**Pendiente para Kevin, fuera de esta puerta:** ejecutar B17–B23 cuando haya base y relevo. Mientras no
se corran, el criterio 2 (*"el enlace usado deja de servir"*) está respaldado por la librería y por el
diseño, pero no por una ejecución propia — y así queda escrito, que es exactamente lo que
`CHECKPOINTS.MD` pide.

---

## 12. Re-revisión

No la hubo: es la primera vuelta y se aprueba en ella.

---

*Nota de proceso: por instrucción explícita de esta corrida, el revisor marcó además
`status: "done"` en `feature_list.json`. `.claude/agents/reviewer.md` reserva esa escritura al
`leader`; queda anotado para que el cambio se pueda revertir si se prefiere el flujo original.*
