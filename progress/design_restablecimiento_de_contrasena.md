# Diseño — feature #5 `restablecimiento_de_contrasena`

**Estado:** `pending`. **Esperando el "go" del usuario para pasar a la fase RED del `implementer`.**

**Disparadores citados en `feature_list.json`** (tabla canónica en
[`.claude/agents/planner.md`](../.claude/agents/planner.md) §Disparadores):
`D3` (toca autenticación y la configuración de better-auth), `D6` (manda datos de contacto a un
servicio externo), `D8` (variables de entorno y secretos nuevos), `D9` (dependencia nueva).

**Decisión de producto ya tomada por el usuario (no se re-abre):** el servicio de correo es **SMTP
genérico vía `nodemailer`**, configurable por variables de entorno. El producto no queda atado a
ningún proveedor.

**Criterios de `acceptance`** (de `feature_list.json`, feature #5):

1. Un usuario puede pedir el restablecimiento y recibe un enlace con vigencia limitada.
2. El enlace usado deja de servir.
3. Ni el token ni el correo aparecen en ningún log.

---

## 1. Encabezado y alcance

### El problema, en una línea

better-auth **ya trae el flujo completo** y la tabla que necesita. Lo confirmé leyendo el código, no
la documentación:

| Pieza | Dónde lo confirmé | Estado |
|---|---|---|
| `POST /request-password-reset` (cuerpo `{ email, redirectTo? }`) | `node_modules/better-auth/dist/api/routes/password.mjs` | **Ya existe** |
| `POST /reset-password` (cuerpo `{ newPassword, token }`) | mismo archivo | **Ya existe** |
| `GET /reset-password/:token?callbackURL=…` (rebote) | mismo archivo | Ya existe; **este diseño no lo usa** (§4.2) |
| Tabla `auth_verification` (`id`, `identifier`, `value`, `"expiresAt"`, `"createdAt"`, `"updatedAt"`) + índice `idx_auth_verification_identifier` | [`sql/001-esquema.sql`](../sql/001-esquema.sql) | **Ya existe. Este diseño NO toca el esquema** |
| Vigencia del token: `emailAndPassword.resetPasswordTokenExpiresIn` (por omisión `3600` s) | `password.mjs`, línea del `getDate(...)` | Existe, hoy **no se configura** |
| Un solo uso: `internalAdapter.consumeVerificationValue(id)` | `password.mjs`, handler de `resetPassword` | **Lo hace cumplir la librería** |
| Límite de peticiones de `/request-password-reset`: **3 cada 60 s** | `node_modules/better-auth/dist/api/rate-limiter/index.mjs`, `getDefaultSpecialRules()` | Ya existe, activo **sólo en producción** (`enabled: options.rateLimit?.enabled ?? isProduction`, en `context/create-context.mjs`) |

**Lo único que falta es `emailAndPassword.sendResetPassword`**, y con él: un servicio de correo, sus
variables de entorno, y la disciplina para que ni el token ni el correo toquen un log.

### Qué SÍ toca

| Archivo | Qué le pasa |
|---|---|
| `src/mail/mail.module.ts` | **Nuevo.** Provee el transporte SMTP y `MailService`; lo cierra al apagar |
| `src/mail/mail.config.ts` | **Nuevo.** `hayCorreoConfigurado()` y `opcionesDeTransporte()` — funciones puras, probables sin SMTP |
| `src/mail/mail.service.ts` | **Nuevo.** `MailService.enviar()`: el único lugar que habla con nodemailer |
| `src/mail/mail.config.spec.ts`, `src/mail/mail.service.spec.ts` | **Nuevos.** Batería §5 |
| `src/auth/password-reset.ts` | **Nuevo.** Construcción del enlace, plantilla del mensaje y la fábrica del callback `sendResetPassword` |
| `src/auth/password-reset.spec.ts` | **Nuevo.** Batería §5 |
| `src/auth/auth.config.ts` | Se extrae `opcionesDeAuth()` (refactor, §4.3) y se añaden `sendResetPassword`, `resetPasswordTokenExpiresIn`, `revokeSessionsOnPasswordReset` y el adaptador de `logger` |
| `src/auth/auth.config.spec.ts` | Se amplía |
| `src/auth/auth.module.ts` | Importa `MailModule`, pasa las dependencias nuevas a `crearAuth` y amplía `leerConfig` |
| `src/config/env.validation.ts` | Variables nuevas (§2.4) y su validación cruzada |
| `src/config/env.validation.spec.ts` | Se amplía |
| `.env.example` | Documenta las variables nuevas con **marcadores, nunca con valores que funcionen** |
| `package.json` / `pnpm-lock.yaml` | `nodemailer` + `@types/nodemailer` (§4.6) |
| `compose.yaml` | **PENDIENTE de aprobación:** servicio `mailpit` bajo perfil, sólo para el Nivel B (§9, P4) |
| `test/app.e2e-spec.ts` | Bloque nuevo B17–B22 (Nivel B, se omite sin base ni SMTP) |
| `README.md`, `docs/verifications.md` §4 y §5 | Al cerrar: variables nuevas, baseline/cobertura y las pruebas negativas que se ejecuten |

### Qué NO toca — y por qué

- **`sql/001-esquema.sql`.** `auth_verification` ya está, con sus seis columnas y su índice. **No hay
  cambio de esquema, no hay `db:cargar --solo-esquema`, no hay que reconstruir índices de trigramas.**
- **`requireEmailVerification`.** Sigue en `false`. Es una decisión explícita, no un olvido: §2.3.
- **`disableSignUp: true`.** No se abre nada. Restablecer no crea usuarios.
- **Ningún controlador nuevo de NestJS**, ninguna ruta nueva en Swagger, ningún DTO de zod de
  contrato público. El motivo está en §2.1 y la alternativa descartada en §7.1.
- **`src/tariffs/**`, `src/searches/**`, `src/common/**`.** El logger transversal **no se modifica**:
  ya cumple lo que el criterio 3 necesita (§4.4).
- **Los guards.** El flujo es público por definición: quien olvidó su contraseña no tiene sesión.

---

## 2. Contrato confirmado (y PENDIENTES)

### 2.1 Los endpoints: son los de better-auth, no unos nuestros

El contrato que consume `arancode-web` es el que ya sirve el handler montado en
[`main.ts`](../src/main.ts) (`app.use('/api/auth', toNodeHandler(auth))`), con el `basePath`
`/api/auth` de [`auth.config.ts`](../src/auth/auth.config.ts):

| Paso | Método y ruta | Cuerpo | Respuesta |
|---|---|---|---|
| 1. Pedir el enlace | `POST /api/auth/request-password-reset` | `{ "email": "…" }` | `200 { "status": true, "message": "If this email exists in our system, check your email for the reset link" }` — **la misma respuesta exista o no el usuario** |
| 2. Fijar la contraseña | `POST /api/auth/reset-password` | `{ "token": "…", "newPassword": "…" }` | `200 { "status": true }` |

Errores del paso 2, tal como los emite la librería: `400 INVALID_TOKEN` (token inexistente, ya
consumido o expirado), `400 PASSWORD_TOO_SHORT` (mínimo 8, el `minPasswordLength` de
`auth.config.ts`), `400 PASSWORD_TOO_LONG` (máximo 128, el valor por omisión de la librería).

**Tres consecuencias que `arancode-web` tiene que conocer, y que son contrato:**

1. **Estas respuestas NO llevan el envoltorio estándar** `{ statusCode, message, resource, isError }`.
   El `ResponseInterceptor` y el `HttpExceptionFilter` son globales **del enrutador de NestJS**, y
   estas rutas no pasan por él (acoplamientos #7 y #8, vistos al revés). El front recibe la forma
   nativa de better-auth.
2. **El `message` viene en inglés** y no es localizable sin envolver la ruta. El front muestra su
   propio texto en español; no reenvía el de la API.
3. **La respuesta del paso 1 es idéntica exista o no el correo** — es protección contra enumeración de
   usuarios, y la librería incluso simula el trabajo para igualar los tiempos. **Cualquier diseño que
   devuelva 404 cuando el correo no existe destruye esa protección**; es una de las dos razones por
   las que aquí no hay fachada (§7.1).

**El front NO debe mandar `redirectTo`.** Si lo manda, `originCheck` lo valida contra
`trustedOrigins` (que en este repo es `CORS_ORIGINS`) y, sobre todo, este diseño **lo ignora**: el
destino del enlace lo decide el servidor (§2.2).

### 2.2 El enlace: apunta al FRONT, y lo decide el servidor

better-auth entrega a `sendResetPassword` tres cosas: `{ user, url, token }`. Su `url` es
`${AUTH_BASE_URL}/api/auth/reset-password/<token>?callbackURL=<redirectTo>`, es decir **la API**, que
después rebota al front. Este diseño **descarta esa `url`** y arma la suya:

```
${PASSWORD_RESET_URL}?token=<token>
```

`PASSWORD_RESET_URL` es una **variable de entorno de la API**: la ruta del front donde vive la
pantalla de restablecimiento. Motivos, en orden de peso:

1. **El destino del enlace no depende de lo que mande el cliente.** Con la `url` de la librería, el
   destino final sale de `redirectTo`, que viene del cuerpo de una petición **pública y sin sesión**.
   `originCheck` lo acota a los orígenes de confianza, pero la superficie sigue existiendo; con una
   variable de entorno no existe.
2. **Un salto menos.** El enlace de la librería obliga a un `GET` a la API que responde 302 al front;
   cada redirección es un lugar donde el token viaja en una **URL** — y las URL terminan en registros
   de acceso, en el historial del navegador y en la cabecera `Referer`. El criterio 3 se defiende
   mejor con un salto que con dos.
3. El rebote de la librería **exige** `callbackURL`; sin él redirige a `/error`. Es decir, para usar
   su `url` habría que obligar al front a mandar `redirectTo` — justo lo que el punto 1 evita.

**Acoplamiento entre repos (`arancode-web`), se declara aquí:**

| Qué hace falta en `arancode-web` | Detalle |
|---|---|
| Pantalla "¿Olvidaste tu contraseña?" | `POST ${API}/api/auth/request-password-reset` con `{ email }`. Muestra **siempre** el mismo mensaje de "si el correo existe, revisa tu bandeja", sin importar la respuesta |
| Ruta nueva de restablecimiento | La que apunte `PASSWORD_RESET_URL`. Lee `?token=`, pide la contraseña nueva dos veces y hace `POST ${API}/api/auth/reset-password` con `{ token, newPassword }` |
| **Borrar el token de la barra de direcciones** | `history.replaceState` en cuanto se lee. Si no, el token queda en el historial y viaja en `Referer` a cualquier recurso de terceros que cargue esa página |
| Sin analítica ni terceros en esa ruta | Un `?token=` en una URL instrumentada se convierte en un token en el registro de otra empresa |
| Traducción de los errores | `INVALID_TOKEN` → "el enlace ya se usó o venció, pide uno nuevo"; `PASSWORD_TOO_SHORT` → mínimo 8 |
| El origen del front en `CORS_ORIGINS` | Ya lo está para el login; se reutiliza |

**La ruta exacta del front y su texto son PENDIENTES** (§9, P1): el nombre lo decide `arancode-web`, y
`PASSWORD_RESET_URL` se configura con lo que ese repo publique.

### 2.3 `requireEmailVerification`: esta feature NO la cambia, y hay que decirlo en voz alta

Hoy está en `false` con este comentario en `auth.config.ts`: *"los 8 usuarios existentes no tienen
correo verificable y no hay servicio de correo configurado. Con esto en true y sin
`sendVerificationEmail`, nadie podría entrar y no habría forma de arreglarlo desde la aplicación"*.

Esta feature agrega servicio de correo, así que la tentación es obvia. **No se hace, y el motivo es
concreto:**

- `auth_user."emailVerified"` es `boolean NOT NULL DEFAULT false`
  ([`sql/001-esquema.sql`](../sql/001-esquema.sql)). Los usuarios existentes se cargaron con ese
  valor por omisión y **no hay ninguna evidencia de que alguno esté en `true`** — en esta máquina no
  existe `sql/salida/003-datos.sql` y no hay base levantada, así que **no se puede comprobar aquí**
  (queda como caso **B22**).
- Con `requireEmailVerification: true`, el `sign-in` de better-auth responde **403** a todo usuario
  con `emailVerified = false` y dispara `sendVerificationEmail` — que este diseño **no configura**.
  El resultado sería: **los 8 usuarios existentes dejan de poder entrar**, que es exactamente la
  regla de negocio que `CLAUDE.md` y `CHECKPOINTS.MD` marcan como irrompible.
- Verificar el correo es **otra** feature: necesita `emailVerification.sendVerificationEmail`, una
  pantalla en el front, y una decisión de negocio sobre qué pasa con las cuentas ya existentes
  (marcarlas verificadas en una migración, o hacer que cada quien verifique). Es D6 + D3 y merece su
  propio diseño.

**Esto se blinda con una prueba de Nivel A** (T22 en §5): si alguien cambia esa bandera, la batería
cae. No es documentación: es un candado.

### 2.4 Variables de entorno nuevas (D8) y su validación

Se agregan a `src/config/env.validation.ts`. **Regla que gobierna esta sección: ningún secreto tiene
valor por omisión.** Un `MAIL_PASSWORD` con valor por omisión es un despliegue de producción que
arranca "bien" con una credencial del repositorio.

| Variable | Tipo en zod | Por omisión | Notas |
|---|---|---|---|
| `MAIL_HOST` | `z.string().min(1)` opcional | **ninguno** | Su presencia es lo que **enciende** la feature (§4.1) |
| `MAIL_PORT` | `puerto` (el helper que ya existe) opcional | **ninguno** cuando hay bloque | Típicamente 587 (STARTTLS) o 465 (TLS implícito) |
| `MAIL_SECURE` | booleano coercionado, opcional | `false` | `true` = TLS desde el primer byte (465). **No es un secreto**, por eso admite omisión |
| `MAIL_USER` | `z.string().min(1)` opcional | **ninguno** | Opcional de verdad: un relevo interno puede no pedir autenticación |
| `MAIL_PASSWORD` | `z.string().min(1)` opcional | **ninguno, jamás** | Obligatorio **si** hay `MAIL_USER` |
| `MAIL_FROM` | `z.string().min(3)` opcional | **ninguno** cuando hay bloque | Admite `arancode <no-reply@dominio>`; por eso **no** es `z.email()` |
| `PASSWORD_RESET_URL` | `urlHttp` (el helper que ya existe) opcional | **ninguno** cuando hay bloque | La ruta del front (§2.2) |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | `z.coerce.number().int().min(5).max(1440)` | `30` | No es secreto: puede tener valor por omisión |

**Tres reglas de validación cruzada**, con `superRefine` sobre el objeto (zod 4):

1. **Bloque completo o bloque ausente.** Si hay `MAIL_HOST`, entonces `MAIL_PORT`, `MAIL_FROM` y
   `PASSWORD_RESET_URL` son obligatorias. Media configuración es la peor de las tres: arranca y falla
   al enviar.
2. **`MAIL_USER` implica `MAIL_PASSWORD`.** Con usuario y sin contraseña, el relevo rechaza la
   autenticación y el síntoma aparece en el primer envío, no al arrancar.
3. **En `production`, el bloque es obligatorio.** Un despliegue de producción sin correo es un
   producto sin forma de recuperar una contraseña, y se descubre el día que alguien la olvida. Fuera
   de producción (desarrollo, pruebas, CI, la máquina de Kevin **que hoy no tiene `.env`**) el bloque
   puede faltar y la aplicación **arranca igual**.
4. **El origen de `PASSWORD_RESET_URL` debe estar en `CORS_ORIGINS`.** Es el candado contra el error
   más probable: mandar a ocho personas un enlace hacia un host equivocado. Va como **PENDIENTE de
   confirmar** (§9, P2) porque endurece la configuración de producción.

`validateEnv` no cambia: ya falla rápido nombrando la variable y la restricción **sin el valor**, que
es justo lo que el criterio 3 necesita del arranque.

⚠️ **`leerConfig` de `auth.module.ts` enumera variable por variable.** Al agregar campos a
`EnvironmentVariables`, el typecheck **obliga** a actualizar esa función (devuelve el tipo completo).
Es un acoplamiento que juega a favor: no se puede olvidar en silencio.

### 2.5 PENDIENTES de confirmar

| # | Qué | Por qué no se puede cerrar aquí |
|---|---|---|
| **P-A** | La ruta exacta del front (`PASSWORD_RESET_URL`) | Vive en `arancode-web`; ver §9 P1 |
| **P-B** | Texto y remitente del correo (`MAIL_FROM`, asunto, firma) | Decisión de negocio; propuesta en §4.2 |
| **P-C** | Servidor SMTP real (host, puerto, si pide autenticación) | No hay `.env` en esta máquina |
| **P-D** | Que los 8 usuarios tengan un correo al que de verdad se pueda escribir | No se puede consultar: no hay base ni `sql/salida/003-datos.sql`. **Caso B22** |

---

## 3. Precedente de la casa a ESPEJAR (no inventar)

| Qué se replica | De dónde | Cómo aplica aquí |
|---|---|---|
| **La escritura la hace better-auth, nosotros no la reimplementamos** | `UsersService.crear` / `vetar` / `cambiarRol` y todo `progress/design_alta_de_usuarios_desde_la_aplicacion.md` | El token, su vigencia, su consumo y el hash de la contraseña nueva son de la librería. Nosotros ponemos **el correo**, nada más |
| **Un proveedor con token de inyección + quién lo cierra** | `AUTH_POOL` / `crearPoolDeAuth` y el `onModuleDestroy` de `AuthModule` | `MAIL_TRANSPORT` con su factory y `MailModule.onModuleDestroy → transporte.close()`. La bitácora de `docs/verifications.md` §5 registra el costo de no hacerlo: *"Jest did not exit one second after the test run"* |
| **Configuración validada al arrancar, nunca `process.env` en crudo** | `crearAuth(config, pool)` recibe `EnvironmentVariables` | `opcionesDeTransporte(config)` recibe lo mismo |
| **Mock tipado de una superficie mínima** | `WinstonLike` en `winston-logger.service.ts` | `TransporteDeCorreo = Pick<Transporter, 'sendMail' \| 'close'>`: se mockea con `jest.Mocked<Pick<…>>`, sin `any` |
| **El log nunca serializa un objeto arbitrario** | `WinstonLoggerService.normalizarMensaje` y su prueba *"no serializa un objeto arbitrario a JSON al registrarlo"* | Es la base del criterio 3 (§4.4) |
| **El secreto nunca sale en el mensaje de error** | `validateEnv`: *"el mensaje nombra la variable y la restricción que no cumplió, nunca su contenido"* | Igual para `MAIL_PASSWORD` |
| **Un hash real nunca se pega en un spec** | `auth.config.spec.ts`: el hash `2y` **se genera** en cada corrida | Los specs de correo usan direcciones `@example.test`, nunca un correo real de la base |

---

## 4. Desglose exacto del cambio

### 4.1 `src/mail/` — el único lugar que habla con SMTP

```
src/mail/mail.config.ts     hayCorreoConfigurado(config), opcionesDeTransporte(config)
src/mail/mail.service.ts    MailService.enviar({ para, asunto, texto, html })
src/mail/mail.module.ts     MAIL_TRANSPORT + MailService, y el cierre del transporte
src/mail/mail.tokens.ts     MAIL_TRANSPORT
```

**Por qué `src/mail/` y no `src/common/mail/`:** `src/common/` guarda los *enhancers* de NestJS
(interceptor, filtro, pipe, swagger) y el logger, que existe **antes** que la DI. El correo es un
servicio con inyección, configuración propia y ciclo de vida propio: encaja en la regla
"`src/<feature>/` con su `*.module.ts` y su `*.service.ts`" de `CLAUDE.md`. Alternativa descartada en
§7.3.

**Tres decisiones dentro del transporte, las tres con consecuencia:**

1. **`logger: false, debug: false`, escritos explícitamente.** Son los valores por omisión de
   nodemailer, y aun así se declaran: con `debug: true` nodemailer vuelca **la conversación SMTP
   completa** a la consola — `RCPT TO:<correo-de-la-persona>` y el `AUTH` en base64. Un `true`
   copiado de un ejemplo de internet convierte el criterio 3 en una fuga de correos **y** de la
   credencial del relevo. Se fija por escrito y **se prueba** (T3).
2. **`pool: false`** (omisión). Sin conexiones persistentes no hay manijas abiertas que impidan a Jest
   terminar. Aun así `MailModule` cierra el transporte en `onModuleDestroy`: es gratis y es la lección
   que ya costó una sesión con `AUTH_POOL`.
3. **`auth` sólo si hay `MAIL_USER`.** Mandar `auth: { user: undefined, pass: undefined }` hace que
   nodemailer intente autenticar con vacíos contra un relevo que no lo pide, y falla el envío con un
   error de SMTP que no apunta a nada (T4).

### 4.2 `src/auth/password-reset.ts` — el enlace y el mensaje

Tres piezas puras y una fábrica:

```ts
export function construirEnlaceDeRestablecimiento(urlDelFront: string, token: string): string;
export function mensajeDeRestablecimiento(enlace: string, minutos: number): { asunto, texto, html };
export function crearSendResetPassword(deps: {
  correo: Pick<MailService, 'enviar'>;
  logger: LoggerService;
  urlDelFront: string;
  minutos: number;
}): (datos: { user: { email: string }; url: string; token: string }) => Promise<void>;
```

- `construirEnlaceDeRestablecimiento` usa `URL` + `searchParams.set('token', token)`: el token queda
  codificado y **no hay concatenación de cadenas** que un token con caracteres especiales pueda
  romper. **El enlace lleva el token y nada más** — ni el correo, ni el `id` del usuario (T12).
- El mensaje, en español de negocios (México), **propuesta a confirmar** (P-B):
  - **Asunto:** `Restablece tu contraseña de arancode`
  - **Cuerpo:** una línea de contexto, el enlace, *"el enlace vence en N minutos y sólo se puede usar
    una vez"*, y *"si tú no lo pediste, ignora este mensaje: tu contraseña no cambia"*.
  - Texto plano **y** HTML. Sin imágenes remotas ni rastreadores: un pixel de seguimiento en este
    correo manda la URL —con el token dentro— al servidor de un tercero.
- `crearSendResetPassword` devuelve el callback que consume better-auth. **Ignora `datos.url`** (la
  de la API, §2.2) y usa `datos.token`.

### 4.3 `src/auth/auth.config.ts` — qué se agrega y qué se extrae

**Se extrae** una función pura (refactor, sin cambio de comportamiento):

```ts
export function opcionesDeAuth(config: EnvironmentVariables, deps: DependenciasDeAuth): BetterAuthOptions;
export function crearAuth(config, pool, deps) { return betterAuth({ database: pool, ...opcionesDeAuth(config, deps) }); }
```

**Por qué es necesario, no cosmético:** `docs/verifications.md` §4 declara que `auth.config.ts` está
parcialmente sin cubrir porque *"construir la instancia de better-auth abre un pool de PostgreSQL"*.
Con las opciones en una función pura, **toda la configuración nueva de esta feature es verificable en
Nivel A** — incluido el candado de `requireEmailVerification` (T22) y que los hashes `2y` siguen
verificando tras el refactor (T23). Sin esa extracción, la mitad de la batería sería "declarar Nivel
B" sobre cosas que sí se pueden probar.

**Se agrega dentro de `emailAndPassword`:**

| Opción | Valor | Por qué |
|---|---|---|
| `sendResetPassword` | el callback de §4.2, **sólo si `hayCorreoConfigurado(config)`** | Ver abajo |
| `resetPasswordTokenExpiresIn` | `PASSWORD_RESET_TOKEN_TTL_MINUTES × 60` (segundos) | Criterio 1: vigencia limitada, y explícita en vez de heredar la hora por omisión de la librería |
| `revokeSessionsOnPasswordReset` | `true` | Quien restablece su contraseña suele hacerlo porque teme que alguien más entró. Dejar viva la sesión del atacante vuelve inútil el restablecimiento. Costo aceptado: al restablecer, la persona sale de sus otros dispositivos |

**El interruptor: `sendResetPassword` se registra sólo si hay correo configurado.** Si no hay bloque
`MAIL_*`, la opción **no se pasa** y better-auth responde `400 RESET_PASSWORD_DISABLED` ("Reset
password isn't enabled") — un apagado **ruidoso**. La alternativa —registrar siempre el callback y
que el envío falle— da un `200 "revisa tu correo"` con un token creado en la base y ningún correo
enviado: la feature *parece* funcionar y no funciona. **Entre fallar fuerte y mentir suave, falla
fuerte.** En producción esto no ocurre nunca: la regla 3 de §2.4 impide arrancar sin el bloque.

**Se agrega fuera de `emailAndPassword`** — el adaptador de `logger` (criterio 3, §4.4).

### 4.4 Criterio 3: el inventario completo de canales de fuga

Este es el corazón del diseño. La pregunta no es "¿logueamos el token?" sino **"¿por dónde podría
salir?"**. Ocho canales, revisados uno por uno contra el código:

| # | Canal | Riesgo real | Qué se hace |
|---|---|---|---|
| **1** | **Nuestro `sendResetPassword`** | Un `logger.log(\`enviado a ${email}: ${url}\`)` de depuración deja correo **y** token en `logs/arancode-*.log`, que rota y se conserva 14 días | La función registra **un evento sin ningún identificador**: ni correo, ni `user.id`, ni token, ni enlace. Se prueba con T14 y T15 |
| **2** | **El volcado SMTP de nodemailer** | `debug: true` imprime `RCPT TO:<correo>` y el `AUTH` del relevo | `logger: false, debug: false` explícitos y probados (T3) |
| **3** | **El error de nodemailer** | `err.message` cita la dirección rechazada, y `err.rejected` / `err.envelope` **siempre** la traen | `MailService.enviar` **captura y traduce**: lanza un `Error` que lleva sólo `err.code` / `err.responseCode`. Nunca `message`, nunca `envelope`. T8 y T9 |
| **4** | **`runInBackgroundOrAwait` de better-auth** ⚠️ | Confirmado en `context/create-context.mjs`: si `sendResetPassword` lanza, hace `logger.error("Failed to run background task:", e)` y el logger por omisión es `console.error(mensaje, ...args)` — **imprime el objeto de error completo** a stdout, que en un contenedor **es un log** | Dos barreras: (a) el error que sale de `MailService` ya viene saneado (canal 3); (b) el adaptador del canal 5 **descarta los `...args`** |
| **5** | **El logger propio de better-auth** | Por omisión escribe a consola en nivel `warn`, fuera de Winston y fuera de los archivos rotados | Se le pasa `logger: { level: 'warn', log: (nivel, mensaje) => appLogger[nivel](mensaje) }`: **sólo el mensaje, los argumentos extra se tiran**. Mismo criterio que `WinstonLoggerService`, que nunca serializa un objeto arbitrario. T25 |
| **6** | **`HttpExceptionFilter`** | Registra `` `${request.method} ${request.url}` `` — **si el token viajara en una URL de una ruta de NestJS, quedaría en disco** | No puede pasar: no se agrega ninguna ruta de NestJS, y el token viaja **siempre en el cuerpo**. Es la segunda razón por la que no hay fachada (§7.1) |
| **7** | **La URL del front** | `?token=…` queda en el historial y viaja en `Referer` | Fuera de este repo: es el acoplamiento declarado en §2.2 (`history.replaceState`, sin terceros en esa ruta) |
| **8** | **`validateEnv` al arrancar** | Un mensaje de validación que citara el valor pondría `MAIL_PASSWORD` en el log del contenedor | Ya resuelto: nombra variable y restricción, nunca el contenido. Se fija con T29 |

**Riesgo residual declarado, fuera del criterio 3:** el token se guarda **en claro** en
`auth_verification.identifier` (`reset-password:<token>`) — lo arma la librería y no es configurable.
Quien pueda leer esa tabla puede fabricar un restablecimiento durante la vigencia del token. No es un
log, así que no viola el criterio 3, pero **se declara**: es un argumento más para que la vigencia sea
corta (30 minutos, no la hora por omisión).

### 4.5 Vigencia y un solo uso: quién los hace cumplir

**Los hace cumplir better-auth, no nosotros.** Confirmado leyendo `password.mjs`:

- **Vigencia:** al pedir el restablecimiento escribe `expiresAt = ahora + resetPasswordTokenExpiresIn`
  en `auth_verification`. Al canjear, `if (!verification || verification.expiresAt < new Date())` →
  `400 INVALID_TOKEN`. Nuestra parte es **configurar el número** y no dejarlo al valor por omisión.
- **Un solo uso:** el canje llama `internalAdapter.consumeVerificationValue(id)`, que **lee y borra**.
  Un segundo intento con el mismo token no encuentra fila → `400 INVALID_TOKEN`.

**Cómo se prueba:** en Nivel A sólo se puede probar lo que es nuestro (que la vigencia sale de la
configuración, T20; que el enlace no lleva nada más que el token, T12). **El comportamiento real —que
el segundo uso falla y que el vencido falla— es Nivel B contra PostgreSQL real: B18 y B19.** No se
simula con un mock del adaptador: un mock que devuelve `null` la segunda vez prueba el mock.

### 4.6 Dependencia nueva (D9): `nodemailer` y sus tipos

| Paquete | Dónde | Motivo |
|---|---|---|
| `nodemailer` | `dependencies` | Es **la** decisión de producto: SMTP genérico, sin atarse a un proveedor. Es CommonJS, así que no añade la fricción de `require(esm)` que ya cuesta `better-auth` y `@nestjs/*` (acoplamiento #16) |
| `@types/nodemailer` | `devDependencies` | nodemailer no publica sus propios tipos. Sin ellos, `strictTypeChecked` convierte cada llamada en `no-unsafe-*` y el CHECK 5c es `[FAIL]` |

**Tres advertencias de `pnpm` en este entorno** (`docs/verifications.md` §6.7 y los comentarios de
[`pnpm-workspace.yaml`](../pnpm-workspace.yaml)):

1. **`minimumReleaseAge`:** pnpm 12 **rechaza** paquetes publicados hace menos de 24 h. Si la versión
   más reciente de `nodemailer` acaba de salir, la instalación falla. **La salida correcta es fijar la
   versión anterior**, no reintroducir `minimumReleaseAgeExclude` — ese bloque se borró a propósito el
   2026-09-10 y volver a ponerlo por prisa es exactamente el ataque a la cadena de suministro contra
   el que protege.
2. **`allowBuilds`:** es una lista de **decisiones**, no un trámite. `nodemailer` no trae scripts de
   instalación, así que **no debe agregarse**. Si la instalación reporta un build ignorado, se lee
   qué paquete es antes de aprobar nada — y nunca `pnpm approve-builds` aceptando todo.
3. **`overrides` y auditoría:** después de instalar, `pnpm audit` tiene que seguir en **0** (el número
   vigente vive en `docs/verifications.md` §4, **no se cita de memoria**). Si nodemailer arrastra un
   aviso, la decisión —override o versión distinta— se documenta ahí mismo.

**`tsconfig.json → types` es una lista EXCLUYENTE** (acoplamiento #15), pero sólo gobierna los
`@types` **globales**. Los tipos de nodemailer se resuelven por el `import`, así que **no debería
hacer falta** agregar una entrada. Queda como **verificación al instalar**: si `tsc --noEmit` se queja
de `nodemailer`, la entrada va en `types` y se anota el porqué.

### 4.7 Firmas nuevas, en un solo bloque

```ts
// src/mail/mail.tokens.ts
export const MAIL_TRANSPORT = 'MAIL_TRANSPORT';

// src/mail/mail.config.ts
export function hayCorreoConfigurado(config: EnvironmentVariables): boolean;
export function opcionesDeTransporte(config: EnvironmentVariables): SMTPTransport.Options;

// src/mail/mail.service.ts
export interface TransporteDeCorreo { sendMail(m: Mail.Options): Promise<unknown>; close(): void }
export interface MensajeDeCorreo { para: string; asunto: string; texto: string; html: string }
@Injectable() export class MailService { enviar(mensaje: MensajeDeCorreo): Promise<void> }

// src/auth/password-reset.ts
export function construirEnlaceDeRestablecimiento(urlDelFront: string, token: string): string;
export function mensajeDeRestablecimiento(enlace: string, minutos: number): Omit<MensajeDeCorreo, 'para'>;
export function crearSendResetPassword(deps: DependenciasDeRestablecimiento): EnviarRestablecimiento;

// src/auth/auth.config.ts
export interface DependenciasDeAuth { logger: LoggerService; enviarRestablecimiento?: EnviarRestablecimiento }
export function opcionesDeAuth(config: EnvironmentVariables, deps: DependenciasDeAuth): BetterAuthOptions;
export function crearAuth(config: EnvironmentVariables, pool: Pool, deps: DependenciasDeAuth): Auth;
```

`AuthModule` importa `MailModule`, inyecta `APP_LOGGER` y `MailService` en la factory de
`BETTER_AUTH`, y arma `deps`. `MailModule` **no** necesita ser `@Global()`: lo consume un solo módulo.

---

## 5. Batería de tests — el plan de trabajo

**`red_modo: nuevo`.** Nada de esto existe: `src/mail/**` y `src/auth/password-reset.ts` no existen,
`opcionesDeAuth` no existe, y las variables de entorno no están en el esquema de zod. La batería
**falla en disco** (errores `TS2307` / `TS2305` además de los `FAIL` de Jest), que es lo que el gate
tolera en fase `red` **sólo** dentro de los archivos del `tdd_contract`.

**Archivos del `tdd_contract`:** `src/mail/mail.config.spec.ts` (nuevo) ·
`src/mail/mail.service.spec.ts` (nuevo) · `src/auth/password-reset.spec.ts` (nuevo) ·
`src/auth/auth.config.spec.ts` (se amplía) · `src/config/env.validation.spec.ts` (se amplía).

| # | `it()` | Archivo | Nivel | Criterio |
|---|---|---|---|---|
| **T1** | `sin MAIL_HOST no hay correo configurado` | `mail.config.spec.ts` | A | 1 |
| **T2** | `con el bloque de correo completo hay correo configurado` | `mail.config.spec.ts` | A | 1 |
| **T3** | `el transporte declara logger y debug en false para no volcar la conversacion SMTP` | `mail.config.spec.ts` | A | **3** |
| **T4** | `no manda credenciales al transporte cuando el relevo no pide autenticacion` | `mail.config.spec.ts` | A | 1 |
| **T5** | `traslada MAIL_SECURE al transporte, que es lo que decide si el trafico va cifrado` | `mail.config.spec.ts` | A | 1 |
| **T6** | `envia el mensaje al destinatario con el remitente de MAIL_FROM` | `mail.service.spec.ts` | A | 1 |
| **T7** | `no registra en el log el destinatario del mensaje` | `mail.service.spec.ts` | A | **3** |
| **T8** | `convierte un fallo de SMTP en un error que no cita el correo del destinatario` | `mail.service.spec.ts` | A | **3** |
| **T9** | `conserva el codigo de SMTP en el error para poder diagnosticar sin el correo` | `mail.service.spec.ts` | A | 3 |
| **T10** | `el enlace apunta al front y no a la API` | `password-reset.spec.ts` | A | 1 |
| **T11** | `el enlace lleva el token en el parametro token` | `password-reset.spec.ts` | A | 1 |
| **T12** | `el enlace no lleva el correo ni el id del usuario: solo el token` | `password-reset.spec.ts` | A | **2** |
| **T13** | `ignora la url que arma better-auth, que pasa por la API` | `password-reset.spec.ts` | A | 1 |
| **T14** | `no escribe el token ni el enlace en el log al enviar` | `password-reset.spec.ts` | A | **3** |
| **T15** | `no escribe el correo del destinatario en el log al enviar` | `password-reset.spec.ts` | A | **3** |
| **T16** | `cuando el envio falla, lo que se registra no contiene el token ni el correo` | `password-reset.spec.ts` | A | **3** |
| **T17** | `cuando el envio falla, el error que propaga a better-auth no contiene el token ni el correo` | `password-reset.spec.ts` | A | **3** |
| **T18** | `el mensaje dice cuantos minutos dura el enlace, tomados de la configuracion` | `password-reset.spec.ts` | A | 1 |
| **T19** | `registra sendResetPassword solo cuando hay correo configurado` | `auth.config.spec.ts` | A | 1 |
| **T20** | `sin correo configurado no registra sendResetPassword, para que el flujo quede apagado y no falle en silencio` | `auth.config.spec.ts` | A | 1 |
| **T21** | `la vigencia del enlace sale de la configuracion y se declara en segundos` | `auth.config.spec.ts` | A | **1** |
| **T22** | `mantiene requireEmailVerification en false: esta feature no la cambia` | `auth.config.spec.ts` | A | 1 |
| **T23** | `revoca las sesiones abiertas al restablecer la contraseña` | `auth.config.spec.ts` | A | 2 |
| **T24** | `sigue verificando con bcrypt un hash con prefijo 2y despues de extraer las opciones` | `auth.config.spec.ts` | A | 1 |
| **T25** | `el logger que recibe better-auth no traslada al log los argumentos extra` | `auth.config.spec.ts` | A | **3** |
| **T26** | `en produccion exige el bloque completo de correo` | `env.validation.spec.ts` | A | 1 |
| **T27** | `no acepta MAIL_USER sin MAIL_PASSWORD, y MAIL_PASSWORD no tiene valor por omision` | `env.validation.spec.ts` | A | 1 |
| **T28** | `rechaza PASSWORD_RESET_URL sin esquema http o https` | `env.validation.spec.ts` | A | 1 |
| **T29** | `el mensaje de validacion nombra MAIL_PASSWORD sin incluir su valor` | `env.validation.spec.ts` | A | **3** |
| **T30** | `fuera de produccion arranca sin el bloque de correo` | `env.validation.spec.ts` | A | 1 |

**Notas de ejecución (para el `implementer`, no son opinables):**

- **Ningún dato real.** Correos `@example.test`, tokens inventados (`tok-de-prueba`), `MAIL_PASSWORD`
  literal `no-es-un-secreto-real`. **Jamás** un hash, un correo o una contraseña de la base: queda en
  el historial de git (`docs/verifications.md` §5 registra que ya se detectó ese intento una vez).
- **T7, T14, T15, T16, T25** afirman sobre un `jest.Mocked<Pick<LoggerService, 'log' | 'warn' |
  'error'>>`: se recorren **todas** las llamadas y se comprueba que **ninguna** cadena contiene el
  token ni el correo. No basta con mirar la primera.
- **T8, T16, T17** construyen el error como lo entrega nodemailer: un `Error` con `code`,
  `responseCode`, `rejected: ['persona@example.test']` y un `message` que cita la dirección. Si el
  fixture no trae la dirección, la prueba no prueba nada.
- **T19–T25** llaman a `opcionesDeAuth(...)` — **nunca** a `crearAuth`: construir la instancia abre un
  pool (`docs/verifications.md` §4).
- **T24** genera su hash `2y` en la corrida, espejando `hashConPrefijo2y` de `auth.config.spec.ts`.
- **Ojo `eslint --fix` (acoplamiento #14):** los fixtures de configuración se declaran con
  `satisfies EnvironmentVariables`, no con anotación de tipo, o `no-misused-spread` tumba el archivo
  en el guardado, que es cuando el hook `PostToolUse` lo corre.
- Mocks tipados siempre (`jest.Mocked<Pick<…>>`), sin `any`, sin `as jest.Mock`, un `expect` sobre el
  resultado por `it()`.

### Lo que queda forzosamente en Nivel B

⚠️ **En esta máquina no hay `.env`, no existe `sql/salida/003-datos.sql` y no hay base de arancode
levantada.** Todo lo que exige PostgreSQL o SMTP reales **se declara pendiente**; no se sustituye con
un mock que devuelve lo que conviene (`CHECKPOINTS.MD`: *"El Nivel B no se sustituye con mocks"*).

| | Qué comprobar | Cómo |
|---|---|---|
| **B17** | **Criterio 1 de punta a punta:** `POST /api/auth/request-password-reset` con un usuario sembrado → llega un correo, el enlace apunta al **front** y trae el `token`; en `auth_verification` aparece una fila `reset-password:*` con `"expiresAt"` ≈ ahora + TTL | bloque nuevo en `test/app.e2e-spec.ts` + un SMTP de pruebas (§9 P4). `pnpm run test:e2e:docker` |
| **B18** | **Criterio 2 entero:** canjear el token → `200`; **volver a canjear el mismo token → `400 INVALID_TOKEN`**, y la fila de `auth_verification` ya no existe | mismo bloque |
| **B19** | **Vigencia:** con la fila `"expiresAt"` puesta en el pasado, el canje responde `400 INVALID_TOKEN`. Es la otra mitad del criterio 1 | mismo bloque |
| **B20** | **Que el restablecimiento no rompe a los 8 usuarios:** tras canjear, la persona entra con la contraseña nueva **y** el `password` de `auth_account` empieza con `$2b$` (bcrypt, no scrypt). `ctx.context.password.hash` usa nuestra función — si el refactor de §4.3 la perdiera, el síntoma sería *"contraseña incorrecta"*. Y la sesión anterior quedó revocada | mismo bloque |
| **B21** | **Criterio 3 de verdad:** correr el flujo completo y buscar el token y el correo en `logs/error-*.log`, `logs/arancode-*.log` **y en la salida de consola del proceso** (canal 4 de §4.4). Cero coincidencias | manual, con el PostgreSQL desechable de `compose.yaml`. **Nunca contra la base con datos reales** |
| **B22** | **Que los 8 usuarios existentes tienen un correo al que se puede escribir**, y qué valor tiene su `"emailVerified"`. Es el dato que decide si algún día se puede encender `requireEmailVerification` (§2.3) | consulta manual contra la base real, **de sólo lectura**, sin volcar los correos a ningún archivo del repo |
| **B23** | **Sin bloque `MAIL_*`**, `POST /api/auth/request-password-reset` responde `400` ("Reset password isn't enabled") y **no** crea fila en `auth_verification` | mismo bloque, con las variables de correo ausentes |

---

## 6. Acoplamientos y riesgos

De los **20 acoplamientos ocultos** de [`.claude/agents/planner.md`](../.claude/agents/planner.md),
aplican éstos:

| # | Acoplamiento | Consecuencia concreta si se ignora **aquí** |
|---|---|---|
| **#1** | **better-auth es dueño de su esquema y consulta las columnas `auth_*` por su nombre exacto en camelCase** | `auth_verification` tiene `"expiresAt"`, `"createdAt"`, `"updatedAt"` entrecomilladas. Cualquier "limpieza" a snake_case deja a TypeORM contento y al restablecimiento buscando una columna que no existe. **Y ningún test unitario lo ve.** Este diseño **no toca el esquema**, y no debe tocarlo |
| **#2** | **Dos pools contra la misma base** | `auth_verification` la escribe el pool de better-auth. No participa de las transacciones de TypeORM: **no se puede** envolver "crear token + registrar evento" en una sola transacción, y creerlo es corrupción silenciosa |
| **#3** | **`password.hash` / `verify` con bcrypt es lo que sostiene el login** | El refactor de §4.3 mueve esas dos funciones de sitio. Si se pierden, los 8 usuarios dejan de entrar **y el síntoma es "contraseña incorrecta", no un error**. Además, el canje llama `ctx.context.password.hash`: sin nuestra función, la contraseña nueva se guardaría con **scrypt** y la persona no podría entrar con la clave que acaba de fijar. T24 (Nivel A) y **B20** (Nivel B) |
| **#4** | **El orden del middleware en `main.ts`** | `/api/auth/*` lo sirve el handler montado **antes** de `express.json()`. Por eso las dos rutas del flujo **no** pasan por NestJS: no tienen el envoltorio estándar (§2.1) y **no las ve el `HttpExceptionFilter`** (canal 6 de §4.4, que es lo que protege el criterio 3). Invertir ese orden, o mover el `app.use`, cambia las dos cosas a la vez |
| **#5** | **`synchronize: false` siempre** | No aplica porque no hay cambio de esquema — y precisamente por eso: si alguien "ayudara" encendiendo `synchronize`, TypeORM no conoce `auth_verification` y **la borraría** |
| **#7** | **`ResponseInterceptor` global** | Al revés de lo habitual: estas rutas **no** lo atraviesan, así que el front **no** recibe `{ statusCode, message, resource, isError }`. Si alguien envuelve el flujo en un controlador para "uniformar", cambia el contrato de `arancode-web` sin que el build lo note (§7.1) |
| **#8** | **`HttpExceptionFilter` global** | Registra `método + URL`. Es el motivo por el que el token **jamás** puede viajar en una ruta ni en una query de NestJS (canal 6) |
| **#9** | **No hay `ValidationPipe` global** | No se agregan endpoints, así que no hay pipe que olvidar. Si en el futuro se añadiera una fachada, sin su `ZodValidationPipe` aceptaría **cualquier** cuerpo |
| **#14** | **`eslint --fix` borra código necesario en cada guardado** | Fixtures con `satisfies`, no con anotación de tipo (§5, notas) |
| **#15** | **`types` de `tsconfig.json` es EXCLUYENTE** | Sólo para `@types` globales; los de nodemailer entran por el `import`. Verificación al instalar (§4.6) |
| **#16** | **ESM puro consumido con `require(esm)`** | `nodemailer` es CommonJS: **no** agrega fricción. Si algún día se cambiara por un cliente ESM puro, Jest lo notaría antes que producción |
| **#19** | **Winston escribe a archivo rotado: lo que se loguea QUEDA EN DISCO** | Es **el** acoplamiento del criterio 3. Un `JSON.stringify` cómodo en `sendResetPassword` deja el correo y el token en `logs/arancode-*.log` durante 14 días y en `logs/error-*.log` durante 30. §4.4 completo |
| **#20** | **`disableSignUp: true`** | El flujo **no** abre registro. Un detalle confirmado leyendo `password.mjs`: si el usuario no tiene fila en `auth_account`, el canje **le crea la credencial**. Es el único camino fuera del plugin `admin` que escribe un `auth_account`, y es correcto: la cuenta ya existía; lo que no existía era su credencial |

**Riesgos propios de esta feature:**

1. **El límite de peticiones vive en memoria del proceso** (`storage: "memory"`, confirmado en
   `create-context.mjs`) y **sólo está activo en producción**. Con más de una instancia de la API, el
   tope de 3 cada 60 s es *por instancia*. Con una sola instancia, como hoy, alcanza.
2. **Enviar correo es una llamada de red dentro del ciclo de la petición.** `runInBackgroundOrAwait`
   **espera** al envío si no hay `advanced.backgroundTasks.handler` configurado (no lo hay). Un relevo
   SMTP lento hace lenta la respuesta de `/request-password-reset`. Aceptado por ahora: la alternativa
   (cola) es desproporcionada para 8 usuarios, y se declara como deuda conocida.
3. **Correo que no llega.** Un relevo mal configurado, un SPF ausente o una carpeta de no deseados
   producen el mismo síntoma para el usuario: "no me llegó nada". Por eso el apagado es ruidoso
   (§4.3) y por eso B17 y B21 existen.

---

## 7. Alternativas descartadas

### 7.1 Una fachada de NestJS sobre `/api/password-reset` (el patrón de la feature #4)

Es el precedente de la casa más cercano —`UsersController` envuelve las rutas del plugin `admin` para
documentarlas en Swagger— y **aun así aquí se descarta**, por tres razones que no aplicaban allá:

1. **Se pierde el límite de peticiones.** `onRequestRateLimit` se invoca en el **handler HTTP** de
   better-auth (`dist/api/index.mjs`); llamar `auth.api.requestPasswordReset()` desde un servicio lo
   **salta**. Quedaría un endpoint público, sin sesión, que dispara correo hacia afuera y sin tope: un
   amplificador de spam con nuestro dominio como remitente.
2. **Se arriesga la protección contra enumeración de usuarios.** La respuesta genérica de better-auth
   es deliberada, e incluso iguala los tiempos. Una fachada con manejo de errores "amable" (404 si el
   correo no existe, como el 409 de correo repetido de la feature #4) convierte el endpoint en un
   verificador de qué correos tienen cuenta.
3. **Aparecen URL propias en el enrutador de NestJS**, y con ellas el `HttpExceptionFilter` que
   registra `método + URL` (canal 6 de §4.4). Hoy el token **no puede** llegar a ese log porque no hay
   ninguna ruta nuestra en el camino.

Lo que se pierde: estas dos rutas no salen en `/api/docs`. Se compensa como ya se compensa el login
—`main.ts` explica en la descripción de Swagger que las rutas de `/api/auth/*` no aparecen— y
ampliando ese párrafo y el `README.md` con el flujo de §2.1, que es donde `arancode-web` va a buscarlo.

### 7.2 Usar la `url` que arma better-auth (enlace → API → 302 → front)

Descartada en §2.2: el destino saldría de `redirectTo`, que viene del cliente; obliga al front a
mandarlo; y suma un salto más en el que el token viaja dentro de una URL.

### 7.3 Poner el correo en `src/common/mail/`

`src/common/` es lo transversal del framework (interceptor, filtro, pipe, logger). El correo es un
servicio con DI, configuración y ciclo de vida: encaja en `src/<feature>/`. Si mañana hay más correos
(verificación, avisos), `src/mail/` ya es el lugar.

### 7.4 `logger: { disabled: true }` para better-auth

Cierra el canal 5 de un tiro, pero también apaga avisos útiles ("Reset password isn't enabled", que es
justo el apagado ruidoso de §4.3). El adaptador que **descarta los argumentos** cierra la fuga y
conserva el aviso.

### 7.5 Encender `requireEmailVerification` en esta misma feature

Descartada en §2.3: dejaría fuera a los 8 usuarios existentes. Es la regla de negocio que
`CHECKPOINTS.MD` marca como irrompible.

---

## 8. Verificación (Definición de Hecho)

Ver [`CHECKPOINTS.MD`](../CHECKPOINTS.MD). Resumen aplicable:

**Nivel A** — `pnpm run harness:verify` en `[OK]`, con:

- Advertencias de deuda **iguales al baseline vigente** de
  [`docs/verifications.md`](../docs/verifications.md) §4. ⚠️ **Léelo del documento, no de memoria.**
- Cobertura **sobre el piso** de `rules.cobertura_minima`, que también vive en §4 y se lee de ahí. Es
  un **trinquete**: esta feature agrega tres archivos nuevos con pruebas propias y saca a
  `auth.config.ts` de su zona no cubierta (§4.3), así que **es probable que haya holgura**. Si el gate
  informa ≥ 5 puntos en las cuatro métricas, **el piso sube en la misma pasada**, en `§4` **y** en
  `feature_list.json`.
- `nest build`, `tsc --noEmit` sobre `src/` **y** `test/`, y `eslint . --max-warnings=0`.
- `pnpm audit` sigue en el número que declara §6.2/§6.3 (hoy 0) tras agregar nodemailer.

**Nivel B** — casos **B17 a B23** de §5, contra el PostgreSQL desechable de `compose.yaml` y un SMTP
de pruebas. **Se declaran en `progress/impl_restablecimiento_de_contrasena.md`** con qué caso, qué
comando, contra qué base y resultado. **En esta máquina hoy no se pueden ejecutar** (sin `.env`, sin
base, sin SMTP): si al cerrar siguen sin ejecutarse, se declaran **pendientes con responsable**, no se
dan por buenos.

**Bitácora de pruebas negativas** (`docs/verifications.md` §5): esta feature debería aportar al menos
una entrada — la natural es *"encender `debug: true` en el transporte y comprobar que el correo del
destinatario aparece en la salida"*, que es lo que justifica T3. Se rompe **a propósito**, se observa,
se restaura y se anota.

**Trazabilidad:** cada criterio de `acceptance` con su entrada en `tdd_contract`:

| Criterio | Nivel A | Nivel B |
|---|---|---|
| 1. Pide el restablecimiento y recibe un enlace con vigencia limitada | T21 (y T1–T6, T10–T11, T13, T18–T20, T22, T24, T26–T28, T30) | B17, B19, B23 |
| 2. El enlace usado deja de servir | T12, T23 | **B18** (la prueba real) |
| 3. Ni el token ni el correo en ningún log | T3, T7, T8, T9, T14, T15, T16, T17, T25, T29 | **B21** |

---

## 9. Preguntas abiertas / decisiones a confirmar

| # | Pregunta | Propuesta del diseño |
|---|---|---|
| **P1** | ¿Qué ruta del front usa `PASSWORD_RESET_URL`, y quién la construye en `arancode-web`? | Es trabajo del otro repo (§2.2). Sin esa ruta, el enlace del correo lleva a un 404 |
| **P2** | ¿Se exige que el origen de `PASSWORD_RESET_URL` esté en `CORS_ORIGINS`? | **Sí** (regla 4 de §2.4): evita mandar a las personas un enlace hacia un host equivocado. Se confirma porque endurece producción |
| **P3** | ¿30 minutos de vigencia? | Sí, en vez de la hora por omisión de la librería. Configurable con `PASSWORD_RESET_TOKEN_TTL_MINUTES` |
| **P4** | ¿Se agrega un SMTP de pruebas (Mailpit) a `compose.yaml` bajo un perfil, para poder ejecutar B17–B21? | Recomendado: sin él, el Nivel B del correo no es reproducible y queda para siempre en "pendiente". Es una imagen más en `compose.yaml`, sólo para pruebas |
| **P5** | ¿`revokeSessionsOnPasswordReset: true`? | Sí (§4.3). Costo: al restablecer, la persona sale de sus otros dispositivos |
| **P6** | Texto, asunto y remitente del correo | Propuesta en §4.2; es decisión de negocio |
| **P7** | ¿Qué correo tienen los 8 usuarios existentes y se les puede escribir? | **No se puede responder aquí** (sin base, sin `sql/salida/003-datos.sql`). Caso **B22** |

---

## 10. Qué NO entra en esta feature, y por qué

- **Verificación de correo (`requireEmailVerification` / `sendVerificationEmail`).** §2.3: dejaría
  fuera a los 8 usuarios existentes. Es otra feature, con su propio diseño y su propia decisión sobre
  las cuentas ya existentes.
- **Cambiar la propia contraseña estando dentro (`changePassword`).** Es otro flujo, con otra
  autorización (exige la contraseña actual) y otro riesgo. No comparte nada con éste salvo la palabra.
- **Que un administrador fije la contraseña de otro (`setUserPassword`).** Ya se descartó en el diseño
  de la feature #4 —permitiría entrar como esa persona sin dejar rastro distinto de un inicio de
  sesión normal— y **esta feature es justo lo que la vuelve innecesaria**.
- **Endpoints propios en Swagger para el flujo.** §7.1.
- **Cola o reintentos de envío.** Riesgo 2 de §6: desproporcionado para 8 usuarios; queda declarado.
- **Plantillas de correo con motor de plantillas, marca o imágenes.** Texto plano y HTML mínimo, sin
  recursos remotos: una imagen remota manda la URL del correo —con el token en el enlace— al servidor
  de un tercero.
- **Notificar por correo otros eventos** (alta de usuario, veto, restablecimiento consumado). El
  `onPasswordReset` de better-auth es el lugar natural para lo último; se deja anotado, no se
  implementa.
- **Cambios de esquema.** `auth_verification` ya existe (§1).

---

> **Regla de oro:** el diseño no arranca la implementación.
> **Esperando el "go" del usuario para pasar a la fase RED del `implementer`.**
> No se cambió `feature_list.json` (la feature sigue en `pending`) ni se tocó `src/`, `test/` ni `sql/`.
