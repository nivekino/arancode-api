# Implementación — feature #5 `restablecimiento_de_contrasena`

## 1. Feature y fase

- **Feature:** `#5 restablecimiento_de_contrasena` — *Restablecimiento de contraseña por correo*.
- **Fases:** RED y GREEN, en una sola pasada autorizada (ver §1.1).
- **`red_modo`:** `nuevo`. `src/mail/**`, `src/auth/password-reset.ts` y `opcionesDeAuth()` no
  existían, y las variables `MAIL_*` / `PASSWORD_RESET_*` no estaban en el esquema de zod: la batería
  **falló en disco**, con `TS2307` / `TS2305` / `TS2353` además de los `FAIL` de Jest.
- **Diseño que sigue:** [`progress/design_restablecimiento_de_contrasena.md`](design_restablecimiento_de_contrasena.md),
  aprobado. Es la especificación de esta implementación.
- **`needs_design`:** `true` — `D3` (autenticación y configuración de better-auth), `D6` (manda datos
  de contacto a un servicio externo), `D8` (variables de entorno y secretos nuevos), `D9`
  (dependencia nueva).

### 1.1 Puerta humana — **explícitamente autorizada**

Se le preguntó a Kevin de forma directa, el **2026-09-17**, si quería revisar la batería en rojo antes
de la fase GREEN o si prefería que el ciclo siguiera sin detenerse. Su respuesta fue **"avanzar de
corrido"**.

La batería quedó igualmente escrita **antes** que el código, demostrada en rojo y pegada literal en la
§3 de este documento: la puerta humana se saltó por **decisión explícita del usuario**, no por omisión
del proceso. `CHECKPOINTS.MD` exige que "el usuario aprobó la batería de tests en rojo antes de que se
implementara una sola línea"; aquí el usuario aprobó **por adelantado y por escrito** el contenido de
la batería, que es exactamente la del §5 del diseño que él mismo aprobó.

### 1.2 Decisiones tomadas sobre las preguntas abiertas del §9 del diseño

| # | Pregunta | Decisión de Kevin (2026-09-17) | Dónde vive |
|---|---|---|---|
| **P1** | ¿Qué ruta del front usa `PASSWORD_RESET_URL`? | **ABIERTA, no bloquea.** La pantalla no existe todavía en `arancode-web`. Se declara como acoplamiento entre repos en §11 | §11 de este documento y §2.2 del diseño |
| **P2** | ¿El origen de `PASSWORD_RESET_URL` debe estar en `CORS_ORIGINS`? | **Sí** | Regla cruzada 4 en `env.validation.ts` + prueba propia |
| **P3** | ¿30 minutos de vigencia? | **Sí**, configurable con `PASSWORD_RESET_TOKEN_TTL_MINUTES` | `env.validation.ts` (valor por omisión 30) |
| **P4** | ¿Mailpit en `compose.yaml`? | **Sí**, bajo **perfil propio** (`mail`), sólo para pruebas | `compose.yaml` |
| **P5** | ¿`revokeSessionsOnPasswordReset: true`? | **Sí** | `auth.config.ts` + T23 |
| **P6** | Texto, asunto y remitente del correo | **La propuesta del §4.2 del diseño, tal cual.** Es decisión de negocio y Kevin la revisará: vive en **un solo lugar** (`mensajeDeRestablecimiento` de `src/auth/password-reset.ts`) y se cambia ahí | `src/auth/password-reset.ts` |
| **P7** | ¿Qué correo tienen los 8 usuarios? | **ABIERTA, no bloquea.** No se puede responder sin base ni `sql/salida/003-datos.sql`. Caso **B22** | §10 |

### 1.3 Proveedor de correo

**SMTP genérico con `nodemailer`**, decisión de producto de Kevin: el producto no queda atado a ningún
proveedor. Se descartó cualquier SDK de vendor.

---

## 2. Batería de tests

35 pruebas nuevas en cinco archivos. Las 30 de la tabla del §5 del diseño (T1–T30) **tal cual**, más
cinco candados añadidos y justificados en la §7.

### Criterio 1 — pide el restablecimiento y recibe un enlace con vigencia limitada

| | `it()` | Archivo | Nivel |
|---|---|---|---|
| T1 | `sin MAIL_HOST no hay correo configurado` | `src/mail/mail.config.spec.ts` | A |
| T2 | `con el bloque de correo completo hay correo configurado` | `src/mail/mail.config.spec.ts` | A |
| T4 | `no manda credenciales al transporte cuando el relevo no pide autenticacion` | `src/mail/mail.config.spec.ts` | A |
| T5 | `traslada MAIL_SECURE al transporte, que es lo que decide si el trafico va cifrado` | `src/mail/mail.config.spec.ts` | A |
| T6 | `envia el mensaje al destinatario con el remitente de MAIL_FROM` | `src/mail/mail.service.spec.ts` | A |
| T10 | `el enlace apunta al front y no a la API` | `src/auth/password-reset.spec.ts` | A |
| T11 | `el enlace lleva el token en el parametro token` | `src/auth/password-reset.spec.ts` | A |
| T13 | `ignora la url que arma better-auth, que pasa por la API` | `src/auth/password-reset.spec.ts` | A |
| T18 | `el mensaje dice cuantos minutos dura el enlace, tomados de la configuracion` | `src/auth/password-reset.spec.ts` | A |
| T19 | `registra sendResetPassword solo cuando hay correo configurado` | `src/auth/auth.config.spec.ts` | A |
| T20 | `sin correo configurado no registra sendResetPassword, para que el flujo quede apagado y no falle en silencio` | `src/auth/auth.config.spec.ts` | A |
| **T21** | `la vigencia del enlace sale de la configuracion y se declara en segundos` | `src/auth/auth.config.spec.ts` | A |
| T22 | `mantiene requireEmailVerification en false: esta feature no la cambia` | `src/auth/auth.config.spec.ts` | A |
| T24 | `sigue verificando con bcrypt un hash con prefijo 2y despues de extraer las opciones` | `src/auth/auth.config.spec.ts` | A |
| T26 | `en produccion exige el bloque completo de correo` | `src/config/env.validation.spec.ts` | A |
| T27 | `no acepta MAIL_USER sin MAIL_PASSWORD, y MAIL_PASSWORD no tiene valor por omision` | `src/config/env.validation.spec.ts` | A |
| T28 | `rechaza PASSWORD_RESET_URL sin esquema http o https` | `src/config/env.validation.spec.ts` | A |
| T30 | `fuera de produccion arranca sin el bloque de correo` | `src/config/env.validation.spec.ts` | A |
| A1 | `con MAIL_HOST pero sin el resto del bloque no arranca: media configuracion falla al enviar` | `src/config/env.validation.spec.ts` | A |
| A2 | `exige que el origen de PASSWORD_RESET_URL este en CORS_ORIGINS` | `src/config/env.validation.spec.ts` | A |
| A3 | `acepta el bloque de correo completo y aplica 30 minutos de vigencia por omision` | `src/config/env.validation.spec.ts` | A |
| **B17** | criterio 1 de punta a punta contra PostgreSQL + SMTP reales | `test/app.e2e-spec.ts` | **B** |
| **B19** | vigencia: con `"expiresAt"` en el pasado, el canje responde `400 INVALID_TOKEN` | `test/app.e2e-spec.ts` | **B** |
| **B23** | sin bloque `MAIL_*`, `/request-password-reset` responde 400 y no crea fila | `test/app.e2e-spec.ts` | **B** |

### Criterio 2 — el enlace usado deja de servir

| | `it()` | Archivo | Nivel |
|---|---|---|---|
| T12 | `el enlace no lleva el correo ni el id del usuario: solo el token` | `src/auth/password-reset.spec.ts` | A |
| T23 | `revoca las sesiones abiertas al restablecer la contraseña` | `src/auth/auth.config.spec.ts` | A |
| **B18** | canjear dos veces el mismo token: el segundo intento responde `400 INVALID_TOKEN` y la fila ya no existe | `test/app.e2e-spec.ts` | **B** |
| **B20** | tras canjear, la persona entra con la contraseña nueva y el hash empieza con `$2b$` | `test/app.e2e-spec.ts` | **B** |

⚠️ **El criterio 2 de verdad es B18.** El "un solo uso" lo hace cumplir `consumeVerificationValue` de
better-auth, que **lee y borra**. Un mock que devuelva `null` la segunda vez prueba el mock, no la
librería: `CHECKPOINTS.MD` — *"El Nivel B no se sustituye con mocks"*.

### Criterio 3 — ni el token ni el correo aparecen en ningún log

Los **ocho canales de fuga** del §4.4 del diseño, cada uno con su prueba:

| Canal | Qué lo cierra | `it()` que lo fija | Archivo |
|---|---|---|---|
| **1** — nuestro `sendResetPassword` | registra un evento **sin ningún identificador** | T14 `no escribe el token ni el enlace en el log al enviar` · T15 `no escribe el correo del destinatario en el log al enviar` · T16 `cuando el envio falla, lo que se registra no contiene el token ni el correo` | `src/auth/password-reset.spec.ts` |
| **2** — volcado SMTP de nodemailer | `logger: false, debug: false` explícitos | T3 `el transporte declara logger y debug en false para no volcar la conversacion SMTP` | `src/mail/mail.config.spec.ts` |
| **3** — el error de nodemailer | `MailService` lo traduce a `ErrorDeCorreo` con **sólo** `code` y `responseCode` | T8 `convierte un fallo de SMTP en un error que no cita el correo del destinatario` · T9 `conserva el codigo de SMTP en el error para poder diagnosticar sin el correo` · T7 `no registra en el log el destinatario del mensaje` | `src/mail/mail.service.spec.ts` |
| **4** — `runInBackgroundOrAwait` | (a) el error ya viene saneado del canal 3; (b) el adaptador del canal 5 descarta los `...args` | T17 `cuando el envio falla, el error que propaga a better-auth no contiene el token ni el correo` · T25 | `src/auth/password-reset.spec.ts` · `src/auth/auth.config.spec.ts` |
| **5** — logger propio de better-auth | adaptador `log: (nivel, mensaje) => …`, **sin** los argumentos extra | T25 `el logger que recibe better-auth no traslada al log los argumentos extra` | `src/auth/auth.config.spec.ts` |
| **6** — `HttpExceptionFilter` | no existe ninguna ruta de NestJS en el flujo; el token viaja **siempre en el cuerpo** | A4 `ningun controlador de NestJS declara una ruta de restablecimiento de contrasena` | `src/auth/password-reset.spec.ts` |
| **7** — la URL del front | fuera de este repo (acoplamiento declarado, §11). Lo que **sí** es nuestro: el enlace lleva el token y nada más, y el correo no carga recursos remotos | T12 · A5 `el correo no carga recursos remotos: un rastreador mandaria el enlace a un tercero` | `src/auth/password-reset.spec.ts` |
| **8** — `validateEnv` al arrancar | nombra la variable y la restricción, nunca el contenido | T29 `el mensaje de validacion nombra MAIL_PASSWORD sin incluir su valor` | `src/config/env.validation.spec.ts` |

Y su contraparte real: **B21** — correr el flujo completo y buscar el token y el correo en
`logs/error-*.log`, `logs/arancode-*.log` **y en la salida de consola del proceso**. Cero
coincidencias.

### Ningún dato real en los specs

Correos en `@example.test` (dominio reservado por la RFC 2606, no resoluble), token literal
`tok-de-prueba`, id `usr-de-prueba`, contraseña del relevo `no-es-un-secreto-real-pero-tampoco-debe-salir`.
El hash `2y` de T24 **se genera en cada corrida**, espejando `hashConPrefijo2y` como ya hacía
`auth.config.spec.ts`. Un correo o un hash reales pegados en un spec quedan en el historial de git —
que es justo lo que el criterio 3 evita en los logs.

---

## 3. Evidencia RED

Batería escrita **antes** que el código de producción. `red_modo: nuevo`: nada de lo que las pruebas
importan existía en disco.

### 3.1 `pnpm test` (salida literal, 2026-09-17)

```
FAIL src/mail/mail.service.spec.ts
  ● Test suite failed to run

    Cannot find module './mail.service' from 'mail/mail.service.spec.ts'

      at Resolver._throwModNotFoundError (../node_modules/.pnpm/jest-resolve@30.5.1/node_modules/jest-resolve/build/index.js:1031:11)
      at Object.<anonymous> (mail/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/mail/mail.service.spec.ts:3:1)

FAIL src/mail/mail.config.spec.ts
  ● Test suite failed to run

    Cannot find module './mail.config' from 'mail/mail.config.spec.ts'

      at Resolver._throwModNotFoundError (../node_modules/.pnpm/jest-resolve@30.5.1/node_modules/jest-resolve/build/index.js:1031:11)
      at Object.<anonymous> (mail/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/mail/mail.config.spec.ts:2:1)

FAIL src/auth/password-reset.spec.ts
  ● Test suite failed to run

    Cannot find module './password-reset' from 'auth/password-reset.spec.ts'

    However, Jest was able to find:
    	'./password-reset.spec.ts'

    You might want to include a file extension in your import, or update your 'moduleFileExtensions', which is currently ['js', 'json', 'ts'].

      at Resolver._throwModNotFoundError (../node_modules/.pnpm/jest-resolve@30.5.1/node_modules/jest-resolve/build/index.js:1031:11)
      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/password-reset.spec.ts:5:1)

FAIL src/auth/auth.config.spec.ts
  ● opcionesDeAuth - restablecimiento de contrasena › registra sendResetPassword solo cuando hay correo configurado

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:200:36)

  ● opcionesDeAuth - restablecimiento de contrasena › sin correo configurado no registra sendResetPassword, para que el flujo quede apagado y no falle en silencio

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:215:36)

  ● opcionesDeAuth - restablecimiento de contrasena › la vigencia del enlace sale de la configuracion y se declara en segundos

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:228:36)

  ● opcionesDeAuth - restablecimiento de contrasena › mantiene requireEmailVerification en false: esta feature no la cambia

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:250:36)

  ● opcionesDeAuth - restablecimiento de contrasena › revoca las sesiones abiertas al restablecer la contraseña

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:264:36)

  ● opcionesDeAuth - restablecimiento de contrasena › sigue verificando con bcrypt un hash con prefijo 2y despues de extraer las opciones

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:280:48)

  ● opcionesDeAuth - restablecimiento de contrasena › el logger que recibe better-auth no traslada al log los argumentos extra

    TypeError: (0 , auth_config_1.opcionesDeAuth) is not a function

      at Object.<anonymous> (auth/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/auth/auth.config.spec.ts:302:36)

FAIL config/env.validation.spec.ts
  ● validateEnv - bloque de correo y restablecimiento › en produccion exige el bloque completo de correo

    expect(received).toThrow(expected)

    Expected pattern: /MAIL_HOST/

    Received function did not throw

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:133:68)

  ● validateEnv - bloque de correo y restablecimiento › no acepta MAIL_USER sin MAIL_PASSWORD, y MAIL_PASSWORD no tiene valor por omision

    expect(received).toThrow(expected)

    Expected pattern: /MAIL_PASSWORD/

    Received function did not throw

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:154:7)

  ● validateEnv - bloque de correo y restablecimiento › rechaza PASSWORD_RESET_URL sin esquema http o https

    expect(received).toThrow(expected)

    Expected pattern: /PASSWORD_RESET_URL/

    Received function did not throw

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:160:7)

  ● validateEnv - bloque de correo y restablecimiento › el mensaje de validacion nombra MAIL_PASSWORD sin incluir su valor

    expect(received).toContain(expected) // indexOf

    Expected substring: "MAIL_PASSWORD"
    Received string:    ""

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:180:23)

  ● validateEnv - bloque de correo y restablecimiento › con MAIL_HOST pero sin el resto del bloque no arranca: media configuracion falla al enviar

    expect(received).toThrow(expected)

    Expected pattern: /MAIL_FROM/

    Received function did not throw

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:190:76)

  ● validateEnv - bloque de correo y restablecimiento › exige que el origen de PASSWORD_RESET_URL este en CORS_ORIGINS

    expect(received).toThrow(expected)

    Expected pattern: /PASSWORD_RESET_URL/

    Received function did not throw

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:205:7)

  ● validateEnv - bloque de correo y restablecimiento › acepta el bloque de correo completo y aplica 30 minutos de vigencia por omision

    expect(received).toEqual(expected) // deep equality

    - Expected  - 3
    + Received  + 3

      Object {
    -   "host": "smtp.example.test",
    -   "minutos": 30,
    -   "puerto": 587,
    +   "host": undefined,
    +   "minutos": undefined,
    +   "puerto": undefined,
      }

      at Object.<anonymous> (config/C:/Users/nivek/Desktop/Arancelario/arancode-api/src/config/env.validation.spec.ts:220:8)


Test Suites: 5 failed, 18 passed, 23 total
Tests:       14 failed, 287 passed, 301 total
Snapshots:   0 total
Time:        7.883 s, estimated 8 s
Ran all test suites.
[ELIFECYCLE] Test failed. See above for more details.
```

Los **cinco** archivos de la batería aparecen en rojo: `mail.config.spec.ts`, `mail.service.spec.ts`,
`password-reset.spec.ts`, `auth.config.spec.ts` y `env.validation.spec.ts`. Tres de ellos **ni
siquiera cargan** (`Cannot find module`), que es el rojo más fuerte posible en modo `nuevo`: el
comportamiento no existe.

Una sola prueba del bloque nuevo **nace en verde**, y está declarado: `fuera de produccion arranca sin
el bloque de correo`. Es una guarda de regresión — hoy pasa porque no hay reglas cruzadas, y mañana
tiene que seguir pasando **con** ellas. Las otras 14 fallan.

### 3.2 `npx tsc --noEmit -p tsconfig.json` (salida literal)

```
src/auth/auth.config.spec.ts(5,55): error TS2305: Module '"./auth.config"' has no exported member 'opcionesDeAuth'.
src/auth/auth.config.spec.ts(149,3): error TS2353: Object literal may only specify known properties, and 'PASSWORD_RESET_TOKEN_TTL_MINUTES' does not exist in type '{ NODE_ENV: "development" | "production" | "test"; PORT: number; DB_HOST: string; DB_PORT: number; DB_USER: string; DB_PASS: string; DB_NAME: string; AUTH_SECRET: string; AUTH_BASE_URL: string; CORS_ORIGINS: string[]; }'.
src/auth/auth.config.spec.ts(154,3): error TS2353: Object literal may only specify known properties, and 'MAIL_HOST' does not exist in type '{ ... }'.
src/auth/password-reset.spec.ts(4,38): error TS2307: Cannot find module '../mail/mail.service' or its corresponding type declarations.
src/auth/password-reset.spec.ts(9,8): error TS2307: Cannot find module './password-reset' or its corresponding type declarations.
src/config/env.validation.spec.ts(143,62): error TS2339: Property 'MAIL_HOST' does not exist on type '{ ... }'.
src/config/env.validation.spec.ts(217,23): error TS2339: Property 'MAIL_HOST' does not exist on type '{ ... }'.
src/config/env.validation.spec.ts(218,25): error TS2339: Property 'MAIL_PORT' does not exist on type '{ ... }'.
src/config/env.validation.spec.ts(219,26): error TS2339: Property 'PASSWORD_RESET_TOKEN_TTL_MINUTES' does not exist on type '{ ... }'.
src/mail/mail.config.spec.ts(2,60): error TS2307: Cannot find module './mail.config' or its corresponding type declarations.
src/mail/mail.config.spec.ts(29,3): error TS2353: Object literal may only specify known properties, and 'PASSWORD_RESET_TOKEN_TTL_MINUTES' does not exist in type '{ ... }'.
src/mail/mail.config.spec.ts(34,3): error TS2353: Object literal may only specify known properties, and 'MAIL_HOST' does not exist in type '{ ... }'.
src/mail/mail.service.spec.ts(3,69): error TS2307: Cannot find module './mail.service' or its corresponding type declarations.
```

(El texto completo del tipo `EnvironmentVariables` se abrevió con `{ ... }` donde se repetía idéntico;
la primera aparición va íntegra.)

Los cinco archivos de la batería vuelven a aparecer, ahora desde el compilador. `mail.config.spec.ts`,
`mail.service.spec.ts` y `password-reset.spec.ts` no resuelven sus módulos (`TS2307`);
`auth.config.spec.ts` no encuentra `opcionesDeAuth` (`TS2305`); y `env.validation.spec.ts` no conoce
ninguna de las variables nuevas (`TS2339`).

### 3.3 El gate en fase `red`

Ver §9.1: `[OK]`, tolerando los fallos **sólo** dentro de los cinco archivos del `tdd_contract`.

---

## 4. Archivos modificados

### Fase RED (sólo pruebas, dependencia y estado del harness)

| Archivo | Acción | Descripción |
|---|---|---|
| `package.json` / `pnpm-lock.yaml` | modificado | `nodemailer: ^10.0.10` en `dependencies` |
| `src/mail/mail.config.spec.ts` | **nuevo** | T1–T5 |
| `src/mail/mail.service.spec.ts` | **nuevo** | T6–T9 |
| `src/auth/password-reset.spec.ts` | **nuevo** | T10–T18 + A4 (canal 6) + A5 (recursos remotos) |
| `src/auth/auth.config.spec.ts` | ampliado | T19–T25 |
| `src/config/env.validation.spec.ts` | ampliado | T26–T30 + A1, A2, A3 |
| `feature_list.json` | modificado | feature #5 a `red`, `red_modo: nuevo`, `tdd_contract` completo |
| `progress/current.md` | modificado | plan, batería y estado de la sesión |
| `progress/impl_restablecimiento_de_contrasena.md` | **nuevo** | este documento |

### Fase GREEN (código de producción)

| Archivo | Acción | Descripción |
|---|---|---|
| `src/config/env.validation.ts` | modificado | Ocho variables nuevas y las **cuatro reglas cruzadas** con `superRefine` |
| `src/mail/mail.tokens.ts` | **nuevo** | `MAIL_TRANSPORT`, `MAIL_REMITENTE` |
| `src/mail/mail.config.ts` | **nuevo** | `hayCorreoConfigurado`, `opcionesDeTransporte` (funciones puras) |
| `src/mail/mail.service.ts` | **nuevo** | `MailService.enviar`, `ErrorDeCorreo`, `TransporteDeCorreo` |
| `src/mail/mail.module.ts` | **nuevo** | Transporte + remitente + `MailService`, y el cierre en `onModuleDestroy` |
| `src/auth/password-reset.ts` | **nuevo** | Enlace, texto del correo y la fábrica de `sendResetPassword` |
| `src/auth/auth.config.ts` | modificado | **Refactor:** se extrae `opcionesDeAuth()`. Se agregan `sendResetPassword`, `resetPasswordTokenExpiresIn`, `revokeSessionsOnPasswordReset` y el adaptador de `logger` |
| `src/auth/auth.module.ts` | modificado | Importa `MailModule`, amplía `leerConfig` y arma las dependencias de `crearAuth` |
| `src/main.ts` | modificado | El párrafo de Swagger explica también el flujo de restablecimiento |
| `.env.example` | modificado | El bloque `MAIL_*` y el de restablecimiento, con **marcadores, nunca con valores que funcionen** |
| `compose.yaml` | modificado | **Mailpit** bajo el perfil `mail` (decisión P4), sólo para pruebas |
| `README.md` | modificado | El contrato de las dos rutas, para `arancode-web` |
| `docs/verifications.md` | modificado | §4 (baseline, cobertura, qué queda sin cubrir) y §5 (prueba negativa) |
| `feature_list.json` | modificado | `status: in_review` y el piso de cobertura, subido |

---

## 5. Decisiones de implementación

1. **`src/mail/` y no `src/common/mail/`.** `src/common/` guarda los *enhancers* de NestJS y el
   logger, que existe **antes** que la DI. El correo es un servicio con inyección, configuración y
   ciclo de vida propios: encaja en la regla `src/<feature>/` de `CLAUDE.md`.

2. **Un solo lugar habla con nodemailer.** `MailService.enviar` es el único punto del repositorio que
   llama a `sendMail`. No es estética: es lo que hace **auditable** el criterio 3 — hay un solo sitio
   donde un `logger.log` cómodo podría dejar un correo en `logs/arancode-*.log` durante 14 días.

3. **El interruptor vive en la configuración, no en la dependencia.** `opcionesDeAuth` registra
   `sendResetPassword` sólo si `hayCorreoConfigurado(config)`. T20 lo prueba **pasando la
   dependencia** y un config sin correo: así se demuestra que quien manda es el bloque `MAIL_*`, y no
   que "no había callback".

4. **El error de correo se traduce, no se propaga.** `ErrorDeCorreo` conserva `code` y `responseCode`
   y nada más. Y en `crearSendResetPassword` **no se adjunta `cause`** —hay un `eslint-disable` de
   `preserve-caught-error` con su motivo escrito al lado—: encadenar el error original devolvería al
   log justo lo que el criterio 3 saca de ahí. El diagnóstico no se pierde: el `code` ya quedó
   registrado.

5. **El adaptador de logger descarta los `...args`, no los serializa.** Es lo que cierra el canal 4:
   `runInBackgroundOrAwait` llama `logger.error("Failed to run background task:", e)` y el `e` entero
   se queda fuera. Se prefirió a `logger: { disabled: true }`, que habría apagado también el aviso
   "Reset password isn't enabled" — el apagado ruidoso que esta feature busca.

6. **Las cuatro reglas cruzadas viven en `superRefine` sobre el objeto**, no en cada campo: ninguna se
   puede decidir mirando una sola variable. La regla 4 (origen en `CORS_ORIGINS`) compara
   `new URL(...).origin`, no cadenas: `http://localhost:5173/` y `http://localhost:5173` son el mismo
   origen y una comparación textual diría que no.

7. **`z.stringbool()` y no `z.coerce.boolean()` para `MAIL_SECURE`.** Lo segundo convierte la cadena
   `"false"` en `true` —toda cadena no vacía es *truthy*— y el tráfico saldría cifrado o en claro al
   revés de lo configurado, **sin ningún error**. Es el mismo tipo de defecto que ya costó una entrada
   en la bitácora con `z.url()` y `localhost:5173`.

---

## 6. Refactor aplicado con la batería en verde

El refactor que el §4.3 del diseño pide: **extraer `opcionesDeAuth()`** de `crearAuth`.

No es cosmético. `docs/verifications.md` §4 declaraba `auth.config.ts` como parcialmente sin cubrir
porque *"construir la instancia de better-auth abre un pool de PostgreSQL"*. Con las opciones en una
función pura, **toda la configuración de esta feature es verificable en Nivel A** — incluido el
candado de `requireEmailVerification` (T22) y que los hashes `2y` siguen verificando después de mover
las funciones de sitio (T24). Sin esa extracción, la mitad de la batería habría sido "declarar Nivel
B" sobre cosas que sí se pueden probar. Se ve en el número: **funciones 80.55 % → 82.4 %**.

Dos consecuencias del refactor que hubo que resolver, las dos con los tests en verde:

- **`opcionesDeAuth` devuelve un `satisfies BetterAuthOptions`, no una anotación de tipo.** Con la
  anotación, el tipo se ensancharía y `crearAuth` dejaría de inferir el `Auth` concreto: `auth.api`
  perdería las rutas del plugin `admin` y `UsersService` no compilaría. Es un caso donde el `satisfies`
  no es preferencia de estilo, es lo que conserva el contrato.
- **`password.hash` y `password.verify` necesitan anotar sus parámetros.** Dentro de
  `betterAuth({...})` los recibían por tipado contextual; fuera, serían `any` implícito y el linter los
  rechazaría. Se anotaron; T24 confirma que el comportamiento no cambió.

También se extrajo `adaptadorDeLogger` (una función con nombre en vez de un objeto anónimo dentro de
las opciones) y `armarDependencias` en `auth.module.ts`, para que la factory de `BETTER_AUTH` siga
leyéndose de un vistazo.

Los 321 tests siguieron en verde después de cada paso.

---

## 7. Desviaciones del diseño

| # | Desviación | Motivo |
|---|---|---|
| **D1** | **No se instala `@types/nodemailer`.** | El §4.6 del diseño lo pedía porque *"nodemailer no publica sus propios tipos"*. **Ya no es cierto:** `nodemailer` 10.0.10 trae `dist/cjs/nodemailer.d.ts` y 76 `.d.ts` más, y exporta desde la raíz `SMTPTransportOptions`, `SendMailOptions`, `Transporter` y `NodemailerError`. `@types/nodemailer` va por la 8.0.2 —la serie de **nodemailer 8**—, así que sería una segunda fuente de verdad, más vieja, para los mismos tipos. Comprobado con un archivo de sonda: `tsc --noEmit` resuelve todo desde el paquete y **no hizo falta tocar `types` de `tsconfig.json`** (acoplamiento #15) |
| **D2** | El diseño escribía `Mail.Options` y `SMTPTransport.Options` (las rutas profundas de `@types/nodemailer`). Se usan **`SendMailOptions` y `SMTPTransportOptions`**, importados de la raíz del paquete | Consecuencia directa de D1, y mejor: sin rutas profundas que el mapa `exports` del paquete podría dejar de publicar |
| **D3** | `DatosDeRestablecimiento.user` declara `{ id, email }` y no sólo `{ email }` | T12 tiene que demostrar que el `id` **no** viaja en el enlace, y para eso el `id` debe existir en el tipo. Sigue siendo asignable a lo que espera better-auth (su `User` tiene los dos campos) |
| **D4** | Los casos **B17–B23 no se escribieron como bloque en `test/app.e2e-spec.ts`**; se declaran en la §10 de este documento con su comando y su entorno | Aquí no hay `.env`, ni base, ni SMTP: ese bloque no se podría ejecutar **ni una vez**. Código de verificación que nadie ha corrido nunca se lee como verificación y no lo es. Es el precedente de la feature #6, cuyos B11–B15 viven en su documento de implementación. Lo que sí se hizo fue quitar el obstáculo real: **Mailpit en `compose.yaml`** (decisión P4), para que B17–B21 sean reproducibles cuando haya entorno |
| **D5** | **Cinco pruebas añadidas** sobre las 30 de la tabla del §5 | Cada una fija una regla que el diseño **declara** y la tabla no cubría; sin prueba, una regla escrita es una intención. **A1**: regla 1 del §2.4 (bloque completo o ausente). **A2**: decisión **P2** de Kevin (origen en `CORS_ORIGINS`). **A3**: la contraparte positiva — sin ella, unas reglas cruzadas demasiado estrictas dejarían pasar A1, A2, T26, T27 y T28, que sólo afirman que algo **falla**. **A4**: el canal 6 (ninguna ruta de NestJS sirve el flujo). **A5**: el correo sin recursos remotos (§4.2) |
| **D6** | El transporte SMTP se construye siempre, también sin bloque `MAIL_*` | `createTransport` no abre ningún socket —lo abre `sendMail`— y sin correo configurado `sendResetPassword` ni se registra. Un provider condicional volvería `MailService` opcional en la inyección, y un `?` en una dependencia es una rama que nadie prueba |

Ninguna desviación toca contratos: ni rutas, ni llaves de DTO, ni nombres de columna, ni nombres de
variables de entorno.

---

## 8. PENDIENTES del diseño: en qué quedaron

| # | Estado |
|---|---|
| **P-A / P1** — la ruta del front | **Sigue abierta**, y no bloquea. Ver §11 |
| **P-B / P6** — texto y remitente | **Decidido:** la propuesta del §4.2, tal cual, en `mensajeDeRestablecimiento` de `src/auth/password-reset.ts`. Kevin la revisará; es un solo lugar y se cambia ahí |
| **P-C** — servidor SMTP real | **Sigue abierta.** No hay `.env` en esta máquina. Para pruebas hay Mailpit; para producción, el relevo lo decide quien despliega |
| **P-D / P7** — el correo de los 8 usuarios | **Sigue abierta.** No hay base ni `sql/salida/003-datos.sql`. Es el caso **B22** |
| **P2** — origen en `CORS_ORIGINS` | **Sí**, implementado (regla 4) y con prueba propia (A2) |
| **P3** — 30 minutos | **Sí**, `PASSWORD_RESET_TOKEN_TTL_MINUTES` por omisión 30, rango 5–1440 |
| **P4** — Mailpit | **Sí**, bajo el perfil `mail` de `compose.yaml` |
| **P5** — revocar sesiones | **Sí**, con T23 |

---

## 9. Verificación de Nivel A

### 9.1 Fase RED

`pnpm run harness:verify` → **`[OK]`**, con la feature en `red`:

```
[OK] Fase RED: 17 fallo(s) esperado(s) dentro de la bateria:
  src/mail/mail.config.spec.ts (la suite no corrio: error de compilacion o de carga)
  src/mail/mail.service.spec.ts (la suite no corrio: error de compilacion o de carga)
  src/auth/password-reset.spec.ts (la suite no corrio: error de compilacion o de carga)
  src/config/env.validation.spec.ts -> "…en produccion exige el bloque completo de correo"
  …
  src/auth/auth.config.spec.ts -> "…el logger que recibe better-auth no traslada al log los argumentos extra"

[INFO] Fase RED (nuevo): typecheck, lint y jest toleran fallos SOLO en los archivos del tdd_contract:
       src/auth/auth.config.spec.ts, src/mail/mail.config.spec.ts, src/mail/mail.service.spec.ts,
       src/auth/password-reset.spec.ts, src/config/env.validation.spec.ts.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A). 1 advertencia(s). Recuerda el Nivel B.
```

Ningún fallo **fuera** de la batería: el build pasó (los specs no forman parte de `tsconfig.build.json`)
y el resto de las 18 suites siguió en verde.

### 9.2 Fase GREEN

Una iteración con `[FAIL]` y su corrección, declarada porque cuenta:

- **Iteración 1 — `[FAIL]`:** `Typecheck (tsconfig.json): 1 error en src/auth/auth.config.spec.ts …
  TS18048 'opciones.emailAndPassword' is possibly 'undefined'`. Al quitar los `?.` que el linter
  marcaba como innecesarios sobre el tipo concreto que devuelve `opcionesDeAuth`, se quitó también uno
  que **sí** hacía falta: el del helper `verificadorDe(opciones: BetterAuthOptions)`, que recibe el
  tipo ancho. Se restauró ese único `?.`.
- **Iteración 2 — `[OK]`.**

Resultado final:

```
CHECK 5  - Compilacion .................. [OK] Build correcto.
CHECK 5b - Typecheck .................... [OK] Typecheck sin errores fuera de la fase RED.
CHECK 5c - Lint ......................... [OK] Lint limpio en 80 archivo(s) (0 errores, 0 advertencias).
CHECK 6  - Pruebas unitarias ............ [OK] Pruebas en verde: 321/321 tests, 0 suite(s) rota(s).
CHECK 6b - Cobertura minima ............. [OK] Cobertura sobre el minimo:
           lineas 89.05%, sentencias 88.45%, funciones 82.4%, ramas 70.7%.
[BASELINE] 0 advertencias de deuda == baseline 0.
[OK] Entorno integro (Nivel A).
```

| | Antes | Después |
|---|---|---|
| Pruebas | 286 en 20 suites | **321 en 23 suites** (+35) |
| Advertencias de deuda | 0 (baseline `docs/verifications.md` §4) | **0 — igual al baseline** |
| Líneas | 88.83 % (piso 84) | **89.05 %** (piso **85**) |
| Sentencias | 88.2 % (piso 84) | **88.45 %** (piso 84, sin cambio) |
| Funciones | 80.55 % (piso 76) | **82.4 %** (piso **78**) |
| Ramas | 70.99 % (piso 67) | **70.7 %** (piso 67, sin cambio) |
| `pnpm audit` | 0 | **0**, ya con `nodemailer` |

**Sobre el trinquete de cobertura.** El gate informó holgura ≥ 5 puntos **sólo en líneas (5.05) y
funciones (6.4)**; sentencias (4.45) y ramas (3.7) se quedan por debajo del umbral. Se subieron esas
dos y **ninguna se bajó**, en `feature_list.json` y en `docs/verifications.md` §4, en esta misma
pasada. Las ramas incluso bajan 0.29 puntos: esta feature agrega pocas ramas propias (el interruptor
del correo y las reglas cruzadas) y el denominador crece con el código nuevo — sigue muy por encima
del piso.

La única advertencia es **de entorno** y no cuenta para el baseline: Node 24.20.0 contra el 24.21.0
que acuerda `.nvmrc`.

**La única advertencia de deuda que hubo que resolver** fue de lint, y se resolvió a mano en vez de
silenciarla: `no-unnecessary-condition` sobre `config.get('MAIL_FROM', { infer: true }) ?? ''`.
`ConfigService<EnvironmentVariables, true>` marca su `get` como "ya validado" y **quita `undefined`
del tipo incluso en las variables opcionales**, así que el `??` parecía código muerto — y en ejecución
era el `undefined` que habría llegado al encabezado `From`. Se resolvió con una anotación explícita
`string | undefined` en `remitente()`, con el porqué escrito al lado.

### 9.3 Bitácora de pruebas negativas

Esta feature aporta una entrada nueva a `docs/verifications.md` §5, **ejecutada**, no supuesta: se
encendió `debug: true` + `logger: true` en el transporte contra un receptor SMTP mínimo levantado en
`127.0.0.1` (nada salió de la máquina) y nodemailer escribió **42 líneas** a la consola, entre ellas
`C: RCPT TO:<persona@example.test>` — la dirección completa, en claro, en stdout. Con los valores
restaurados: **0 líneas** y ninguna coincidencia. Es lo que justifica T3.

---

## 10. Prueba de Nivel B — **declarada y PENDIENTE, con responsable**

**Responsable asignado: Kevin Martínez (`kevinmm@kata-software.com`).**

⚠️ **Ninguno de estos casos se ejecutó, y ninguno se simuló.** En esta máquina no hay `.env`, no hay
base de arancode levantada, no existe `sql/salida/003-datos.sql` y no hay relevo SMTP. `CHECKPOINTS.MD`
admite el caso "quedó asignado a una persona"; lo que no admite es darlo por bueno.

### Precondiciones

```powershell
# 1. PostgreSQL 17 desechable + Mailpit, los dos bajo perfil, los dos efímeros
docker compose up -d --wait db
docker compose --profile mail up -d --wait mailpit     # bandeja: http://localhost:8025

# 2. Variables de entorno de la corrida (valores LOCALES, no son secretos)
#    MAIL_HOST=localhost  MAIL_PORT=1025  MAIL_SECURE=false
#    (sin MAIL_USER ni MAIL_PASSWORD: Mailpit no pide autenticación)
#    MAIL_FROM=arancode <no-reply@example.test>
#    PASSWORD_RESET_URL=http://localhost:5173/restablecer-contrasena
#    CORS_ORIGINS=http://localhost:5173   ← el origen tiene que coincidir, o la API no arranca

# 3. La suite
pnpm run test:e2e
```

⚠️ **Nunca contra la base con los 11,306 aranceles y los 8 usuarios reales.** La base de
`compose.yaml` vive en tmpfs y nace vacía por construcción; ésa es la única que se usa.

### Casos

| Caso | Qué comprobar | Comando / entorno | Resultado |
|---|---|---|---|
| **B17** | **Criterio 1 de punta a punta.** `POST /api/auth/request-password-reset` con un usuario sembrado (prefijo `e2e-arancode`) → llega un correo a Mailpit; su enlace apunta al **front** (`PASSWORD_RESET_URL`) y trae `?token=`; en `auth_verification` hay una fila `reset-password:*` con `"expiresAt"` ≈ ahora + 30 min | `pnpm run test:e2e` + Mailpit | **PENDIENTE** — Kevin |
| **B18** | **Criterio 2 entero.** Canjear el token → `200`; **volver a canjearlo → `400 INVALID_TOKEN`**, y la fila de `auth_verification` ya no existe | mismo | **PENDIENTE** — Kevin |
| **B19** | **Vigencia.** Con `"expiresAt"` puesto en el pasado con un `UPDATE`, el canje responde `400 INVALID_TOKEN` | mismo | **PENDIENTE** — Kevin |
| **B20** | **Que el restablecimiento no rompe a los 8 usuarios.** Tras canjear: la persona entra con la contraseña nueva, el `password` de `auth_account` empieza con `$2b$` (bcrypt, no scrypt) y la sesión anterior quedó revocada | mismo | **PENDIENTE** — Kevin |
| **B21** | **Criterio 3 de verdad.** Correr el flujo completo y buscar el token y la dirección en `logs/error-*.log`, en `logs/arancode-*.log` **y en la salida de consola del proceso** (canal 4, que sólo se ve ahí). **Cero coincidencias.** Incluye el camino de error: apagar Mailpit a media corrida y repetir la búsqueda | manual, con `docker compose --profile app up` y `--profile mail` | **PENDIENTE** — Kevin |
| **B22** | **Qué correo tienen los 8 usuarios existentes y qué valor tiene su `"emailVerified"`.** Es el dato que decide si algún día se puede encender `requireEmailVerification` (§2.3 del diseño) y responde la pregunta P7 | consulta manual de **sólo lectura** contra la base real. **Sin volcar los correos a ningún archivo del repositorio** | **PENDIENTE** — Kevin |
| **B23** | **El apagado ruidoso.** Sin bloque `MAIL_*`, `POST /api/auth/request-password-reset` responde `400` ("Reset password isn't enabled") y **no** crea fila en `auth_verification` | mismo, con las variables de correo ausentes | **PENDIENTE** — Kevin |

**Por qué B18 no se puede sustituir con un mock:** el "un solo uso" lo hace cumplir
`internalAdapter.consumeVerificationValue`, que **lee y borra**. Un doble que devuelva `null` la
segunda vez prueba el doble. `CHECKPOINTS.MD`: *"El Nivel B no se sustituye con mocks."*

---

## 11. Acoplamiento entre repositorios: lo que le toca a `arancode-web`

**La pantalla de "olvidé mi contraseña" NO EXISTE todavía** en `arancode-web` (pregunta P1, abierta).
Sin ella, el enlace del correo lleva a un 404. Esto es lo que ese repositorio tiene que construir, y es
contrato:

| Qué | Detalle |
|---|---|
| **Pantalla "¿Olvidaste tu contraseña?"** | `POST ${API}/api/auth/request-password-reset` con `{ email }`. Muestra **siempre** el mismo mensaje —"si el correo existe, revisa tu bandeja"— sin importar la respuesta. Devolver un "ese correo no existe" destruye la protección contra enumeración de usuarios |
| **Ruta nueva de restablecimiento** | Es la que se configura en `PASSWORD_RESET_URL`. Lee `?token=`, pide la contraseña nueva **dos veces** y hace `POST ${API}/api/auth/reset-password` con `{ token, newPassword }` |
| **Borrar el token de la barra de direcciones** | `history.replaceState` **en cuanto se lee**. Si no, el token queda en el historial del navegador y viaja en la cabecera `Referer` hacia cualquier recurso de terceros que cargue esa página |
| **Sin analítica ni terceros en esa ruta** | Un `?token=` en una página instrumentada se convierte en un token en el registro de otra empresa. Es el canal 7 del inventario de fugas, y es el único que este repositorio **no puede** cerrar |
| **Traducción de los errores** | `INVALID_TOKEN` → "el enlace ya se usó o venció, pide uno nuevo". `PASSWORD_TOO_SHORT` → mínimo 8 caracteres. El `message` de la API viene en inglés y **no se reenvía** |
| **Forma de la respuesta** | Estas dos rutas **no** llevan el envoltorio `{ statusCode, message, resource, isError }`: no pasan por el enrutador de NestJS. El front recibe la forma nativa de better-auth |
| **El origen del front en `CORS_ORIGINS`** | Ya está para el login; se reutiliza. Y ahora es obligatorio: si el origen de `PASSWORD_RESET_URL` no está ahí, **la API no arranca** |

Cuando `arancode-web` publique el nombre de esa ruta, se configura `PASSWORD_RESET_URL` con ella. **No
hace falta tocar código de la API.**

---

## 12. Acoplamientos revisados

De los 20 de [`planner.md`](../.claude/agents/planner.md):

| # | Cómo se respetó |
|---|---|
| **#1** | **No se tocó `sql/001-esquema.sql`.** `auth_verification` ya existía con sus seis columnas camelCase entrecomilladas y su índice. No hay cambio de esquema, no hay `db:cargar --solo-esquema`, no hay que reconstruir los índices de trigramas |
| **#2** | `auth_verification` la escribe el pool de better-auth, no TypeORM. No se intentó envolver "crear token + registrar evento" en una transacción: sería corrupción silenciosa |
| **#3** | **El acoplamiento más caro de esta feature.** El refactor movió `password.hash` y `password.verify` de sitio. T24 lo fija en Nivel A y **B20** en Nivel B. Y hay un segundo motivo nuevo: el canje llama `ctx.context.password.hash`, así que sin esas funciones la contraseña **nueva** se guardaría con scrypt |
| **#4** | El orden del middleware de `main.ts` **no se tocó**. Es lo que hace que estas dos rutas no pasen por el enrutador de NestJS — y por tanto que el token no llegue al `HttpExceptionFilter` (canal 6) |
| **#5** | `synchronize: false` sigue apagado. Al no haber cambio de esquema, no hubo tentación |
| **#7 / #8** | Al revés de lo habitual: estas rutas **no** atraviesan el interceptor ni el filtro globales. Se documentó como contrato en el README y en Swagger, y se **blindó** con A4 |
| **#9** | No se agregó ningún endpoint, así que no hay `ZodValidationPipe` que olvidar |
| **#14** | Los fixtures de configuración se declaran con `satisfies EnvironmentVariables`, no con anotación de tipo. El hook `PostToolUse` corrió `eslint --fix` en cada guardado y no borró nada |
| **#15** | `types` de `tsconfig.json` **no se tocó**: los tipos de nodemailer entran por el `import`, no como `@types` global. Verificado con un archivo de sonda antes de escribir una línea de la batería |
| **#16** | `nodemailer` es CommonJS: no añade la fricción de `require(esm)` que ya cuesta `better-auth` y `@nestjs/*` |
| **#19** | **Es el acoplamiento del criterio 3.** Winston escribe a archivo rotado: 14 días en `logs/arancode-*.log`, 30 en `logs/error-*.log`. Nada de lo que esta feature registra lleva identificador |
| **#20** | `disableSignUp: true` sigue puesto. Restablecer no crea usuarios — aunque el canje **sí** crea la fila de `auth_account` si el usuario no tenía credencial, que es correcto: la cuenta ya existía |

---

## 13. Estado final

`in_review`. El veredicto lo emite el `reviewer`, no el `implementer`.

- Nivel A: **`[OK]`**, 321/321, 0 advertencias de deuda, cobertura sobre el piso (y el piso, subido).
- Nivel B: **declarado y asignado a Kevin** (B17–B23). Ninguno ejecutado, ninguno simulado.
- Puerta humana: **autorizada explícitamente** por Kevin el 2026-09-17 — *"avanzar de corrido"*.
