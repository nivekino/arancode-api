# arancode-api

API de consulta y administración del **arancel aduanero**: un árbol de cinco niveles
(capítulo → partida → subpartida → arancel) con **sinónimos** — los términos comerciales con los que la
gente busca de verdad ("Café molido sin descafeinar" → `0901.21.00`).

**NestJS 12 + TypeORM/PostgreSQL**, con **better-auth** para la sesión y **zod** para todos los
contratos.

| | |
|---|---|
| **Runtime** | Node 24 LTS (`.nvmrc`) · TypeScript 6.0 |
| **Gestor** | pnpm 12 (fijado en `packageManager`; se activa con `corepack enable pnpm`) |
| **Framework** | NestJS 12 · TypeORM 1.x · PostgreSQL 17 |
| **Autenticación** | better-auth 1.7 (cookie de sesión) + plugin `admin` |
| **Contratos** | zod 4 — validación, tipos y Swagger salen del mismo esquema |
| **Excel** | exceljs |
| **Front** | [`../arancode-web`](../arancode-web) (React 19 + Vite) |

---

## Puesta en marcha

```bash
pnpm install --frozen-lockfile
cp .env.example .env          # y edita AUTH_SECRET (mínimo 32 caracteres)

docker compose up -d --wait db   # PostgreSQL 17 desechable
pnpm run db:cargar                # esquema + datos + índices de búsqueda
pnpm run start:dev                # http://localhost:3000/api/docs
```

Los datos iniciales viven en `sql/salida/003-datos.sql`, que **no se versiona**: trae los correos y
los hashes reales de las personas. Sin ese archivo, `pnpm run db:cargar -- --sin-datos` levanta el
esquema y los índices sobre una base vacía.

`db:cargar` informa **cada fila descartada con su motivo**. Revísalo: los descartes son decisiones
del script, no errores.

---

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm run start:dev` | API en modo watch |
| `pnpm run harness:verify` | **Nivel A completo**: estructura + build + typecheck + lint + jest + cobertura |
| `pnpm run harness:estructura` | Solo estructura (rápido). **No cierra una feature** |
| `pnpm test` / `pnpm run test:cov` | Pruebas unitarias / con cobertura |
| `pnpm run test:e2e:docker` | **Nivel B** contra PostgreSQL desechable |
| `pnpm run lint` / `lint:check` | Autocorrige / verifica con `--max-warnings=0` |
| `pnpm run typecheck` | `tsc --noEmit` sobre `src/` **y** `test/` |
| `pnpm run db:cargar` | Aplica esquema, datos e índices (`--solo-esquema`, `--sin-datos`) |

---

## Estructura

```
src/
├─ main.ts            arranque: el ORDEN del middleware importa (ver los comentarios)
├─ app.module.ts      config, TypeORM (synchronize: false), interceptor y filtro globales
├─ config/            esquema de entorno con zod
├─ common/            interceptor, filtro, pipe de zod, conversor a Swagger, logger
├─ auth/              instancia de better-auth, guards de sesión y de rol, decoradores
├─ users/             perfil y listado (lectura de auth_user)
├─ tariffs/           tariff-code.ts (las REGLAS), servicio, importador de Excel, entidades
└─ searches/          bitácora de búsquedas y sus consultas agregadas

sql/
├─ 001-esquema.sql            tablas, llaves, restricciones, arancode_normalizar
└─ 002-indices-busqueda.sql   índices GIN de trigramas (van DESPUÉS de cargar los datos)

scripts/db/                   aplicador de esquema, datos e índices
```

---

## Documentación

| Documento | Contenido |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Rol, patrón de trabajo, convenciones y reglas de negocio críticas |
| [`AGENTS.MD`](AGENTS.MD) | Mapa de navegación: qué leer y cuándo |
| [`CHECKPOINTS.MD`](CHECKPOINTS.MD) | Definición de "Hecho" |
| [`docs/verifications.md`](docs/verifications.md) | El gate de dos niveles, la línea base, la bitácora de pruebas negativas y los techos del toolchain |
| [`.claude/agents/planner.md`](.claude/agents/planner.md) | Disparadores de diseño y los **20 acoplamientos ocultos** del proyecto |

---

## Restablecimiento de contraseña (contrato para `arancode-web`)

Lo sirve **better-auth**, no un controlador nuestro, así que **no aparece en `/api/docs`** y **no
lleva el envoltorio estándar** `{ statusCode, message, resource, isError }`: el front recibe la forma
nativa de la librería, con el `message` en inglés.

| Paso | Método y ruta | Cuerpo | Respuesta |
|---|---|---|---|
| 1. Pedir el enlace | `POST /api/auth/request-password-reset` | `{ "email": "…" }` | `200 { "status": true, "message": "If this email exists…" }` — **idéntica exista o no el usuario** |
| 2. Fijar la contraseña | `POST /api/auth/reset-password` | `{ "token": "…", "newPassword": "…" }` | `200 { "status": true }` |

Errores del paso 2: `400 INVALID_TOKEN` (inexistente, ya usado o vencido), `400 PASSWORD_TOO_SHORT`
(mínimo 8), `400 PASSWORD_TOO_LONG` (máximo 128).

Cuatro cosas que el front tiene que respetar:

1. **No mandes `redirectTo`.** El destino del enlace lo decide el servidor con `PASSWORD_RESET_URL`.
2. **Muestra siempre el mismo mensaje** en el paso 1, exista o no el correo: la respuesta genérica es
   la protección contra enumeración de usuarios, y la librería incluso iguala los tiempos.
3. **Borra el token de la barra de direcciones** con `history.replaceState` en cuanto lo leas. Si no,
   queda en el historial y viaja en la cabecera `Referer`.
4. **Sin analítica ni recursos de terceros en esa ruta.** Un `?token=` en una página instrumentada es
   un token en el registro de otra empresa.

El flujo se enciende con el bloque `MAIL_*` de [`.env.example`](.env.example). **Sin él la API
arranca igual y el paso 1 responde `400 "Reset password isn't enabled"`**: es un apagado ruidoso a
propósito, porque la alternativa —un `200 "revisa tu correo"` sin correo enviado— parece funcionar.
En `production` el bloque es obligatorio y la API no arranca sin él.

Para probarlo en local sin relevo real hay un **Mailpit** bajo su propio perfil:
`docker compose --profile mail up -d --wait mailpit` y la bandeja en `http://localhost:8025`.

---

## Lo que hay que saber antes de tocar el código

Tres cosas fallan **en silencio** en este repositorio. La lista completa (veinte puntos) está en
[`planner.md`](.claude/agents/planner.md); estas son las que más cuestan:

1. **better-auth arma su propio SQL** y consulta las columnas `auth_*` por su nombre exacto en
   camelCase. Renombrar `"emailVerified"` a snake_case compila, pasa las 202 pruebas y **rompe el
   login**.
2. **Los hashes que ya están en la base son bcrypt con prefijo `2y`** y better-auth usa scrypt
   por omisión. Lo que lo sostiene es `emailAndPassword.password.verify` en `auth.config.ts`. Si se
   quita, el síntoma es *"contraseña incorrecta"* — no un error.
3. **La normalización de búsqueda vive en dos lados** (`arancode_normalizar` en SQL y
   `normalizarTermino` en TypeScript) y **tiene que coincidir**. Si se separan, la búsqueda devuelve
   menos de lo que debería sin ningún error, porque el índice guarda el resultado de la función SQL.

---

## Verificación

El repositorio usa un **gate de dos niveles**:

- **Nivel A** (`pnpm run harness:verify`): automático, determinista, es la puerta que nunca se salta.
- **Nivel B** (`pnpm run test:e2e:docker`): comportamiento contra PostgreSQL real. No se sustituye con
  mocks; se **declara** en `progress/impl_<name>.md`.

`[OK]` no significa "probado": significa "el Nivel A pasó".
