# Plan de migración — AranCode → arancode-api

Mapeo de arquitectura, **mapeo columna por columna** del esquema, y el estado de cada pieza. Este
documento es el que se consulta al diseñar una feature que replica lógica heredada; los defectos del
origen y su evidencia en los datos están en [`00-analisis-origen.md`](00-analisis-origen.md).

---

## 1. Mapeo de arquitectura

| AranCode (CodeIgniter 4) | arancode-api (NestJS 12) | Nota |
|---|---|---|
| `app/Config/Routes.php` | Decoradores `@Controller` / `@Get` / `@Post` | Las rutas viven junto al método |
| `app/Controllers/AuthController.php` | **better-auth** (`/api/auth/*`) | No hay controlador propio: lo sirve el handler montado en `main.ts` |
| `app/Controllers/TariffsController.php` | `src/tariffs/tariffs.controller.ts` + `tariffs.service.ts` + `tariff-import.service.ts` | El controlador de 700 líneas se parte en tres |
| `app/Controllers/SearchesController.php` | `src/searches/searches.controller.ts` | Ahora **lee** la bitácora; escribirla es efecto de la búsqueda |
| `app/Controllers/DashboardController.php` | — | Vista del front; no hay endpoint |
| `app/Controllers/JsViewController.php` | — | Servía archivos del código fuente; el front es una app aparte |
| `app/Models/*.php` (`new UsersModel()` por método) | Entidades TypeORM + `@InjectRepository` | Inyectable, y por tanto sustituible en una prueba |
| `app/Filters/JwtAuthFilter.php` | `src/auth/guards/session.guard.ts` | 9 comprobaciones + rotación de token → `auth.api.getSession` |
| `app/Filters/JwtAuthViewFilter.php`, `GuestFilter.php` | — | Protegían **vistas**; eso es del front ahora |
| `app/Services/JwtService.php` | **better-auth** | Firma, decodificación y sesión |
| `app/Helpers/utils_helper.php` → `identifyLevel`, `formatCodeByLevel`, `getParentCodes`, `getCodeUpToLevel` | `src/tariffs/tariff-code.ts` | Única fuente de verdad del cálculo |
| `app/Helpers/utils_helper.php` → `get_parent_id_by_code` | **descartada** | Segunda implementación, con dos defectos (§2.5 del análisis) |
| `app/Helpers/utils_helper.php` → `auth()`, `user()` | `@CurrentUser()` + `SessionGuard` | Sin funciones globales que consulten la base |
| `app/Helpers/utils_helper.php` → `module_view`, `assets`, `aside` | — | Del front |
| `$this->validate($rules, $messages)` | Esquemas de zod + `ZodValidationPipe` | El contrato es un dato, no un arreglo de cadenas |
| `$this->respond([...])` por controlador | `ResponseInterceptor` global | Una sola forma de respuesta |
| `$this->fail(...)` / `ResponseTrait` | `HttpExceptionFilter` global | Y traduce los códigos de PostgreSQL |
| `log_message('error', ...)` | `WinstonLoggerService` | Rotación por tamaño y fecha, archivo de errores aparte |
| `phpoffice/phpspreadsheet` | `exceljs` | |
| `firebase/php-jwt` + `ramsey/uuid` | `better-auth` | |
| MySQL / MyISAM | PostgreSQL | Llaves foráneas que **sí** se aplican, `pg_trgm`, `unaccent` |
| Migraciones de CodeIgniter (tabla `migrations`) | `sql/001-esquema.sql` + `sql/002-indices-busqueda.sql` | SQL versionado; `synchronize` apagado siempre |
| *(sin equivalente)* | `sql/…/003-datos.sql` | Lo genera `pnpm run db:convertir` desde el volcado |

---

## 2. Estructura destino

```
src/
├─ main.ts                       arranque: ORDEN del middleware (better-auth antes de los parsers)
├─ app.module.ts                 raíz: config, TypeORM (synchronize: false), interceptor y filtro globales
├─ app.controller.ts / .service   GET /api/ — estado, incluida la conexión a la base
├─ config/
│  └─ env.validation.ts          esquema de entorno con zod
├─ common/
│  ├─ interceptors/              ResponseInterceptor (envoltorio estándar)
│  ├─ filters/                   HttpExceptionFilter (+ traducción de códigos de PostgreSQL)
│  ├─ pipes/                     ZodValidationPipe
│  ├─ swagger/                   zod → esquema de OpenAPI (un solo contrato)
│  ├─ interfaces/                ApiResponse
│  └─ logger/                    WinstonLoggerService + configuración
├─ auth/
│  ├─ auth.config.ts             instancia de better-auth: bcrypt heredado, plugin admin, cookies
│  ├─ auth.module.ts             @Global: provee la instancia y los dos guards
│  ├─ guards/                    SessionGuard, RolesGuard
│  └─ decorators/                @CurrentUser, @Roles
├─ users/                        entidad auth_user (lectura), perfil y listado
├─ tariffs/
│  ├─ tariff-code.ts             REGLAS del código: nivel, formato, ancestros
│  ├─ tariffs.service.ts         árbol, búsqueda, alta, edición transaccional, borrado
│  ├─ tariff-import.service.ts   importación de Excel (aranceles y sinónimos)
│  ├─ entities/                  Tariff, Synonym
│  ├─ enums/                     TariffLevel + etiquetas
│  └─ dto/                       esquemas de zod (entrada y salida)
└─ searches/                     bitácora: registro y consultas agregadas
```

---

## 3. Mapeo del esquema, columna por columna

Los nombres se normalizaron (decisión tomada al inicio de la migración). Lo aplica
`scripts/migracion/mysql-a-postgres.mjs`; si el esquema cambia, **cambia ahí en la misma pasada**: no hay
nada que detecte la desincronización.

### 3.1 `users` → `auth_user` + `auth_account`

| Origen | Destino | Transformación |
|---|---|---|
| `id_user` (int) | `auth_user.id` (text) | `usr_<id_user>` — reejecutable y rastreable |
| `firstname` + `lastname` | `name` | Unidos, cada parte recortada |
| `username` | `username` | `additionalField`, `input: false` |
| `email` | `email` | En minúsculas; es la credencial ahora |
| `password` | `auth_account.password` | Prefijo `2y` → `2b`; mismo bcrypt, mismo costo |
| `role_id` (FK a `roles`) | `role` (text + CHECK) | 1 → `admin`, **cualquier otro** → `client` |
| `status_id` (FK a `status_catalog`) | `banned` (bool) | Invertido. `banned` **lo hace cumplir** better-auth |
| — | `banReason` | `'Inactivo en el sistema anterior'` para los vetados |
| `last_login_at` | — | better-auth lo deriva de `auth_session` |
| `created_at` / `updated_at` | `"createdAt"` / `"updatedAt"` | `datetime` → `timestamptz`, etiquetado UTC |

### 3.2 `tariffs` → `tariffs`

| Origen | Destino | Transformación |
|---|---|---|
| `id_tariff` | `id` (bigserial) | **Se conservan los ids del origen**, y después `setval` |
| `parent_id` | `parent_id` | Se asigna en un **segundo paso** (la FK es auto-referencial) |
| `id_whodidit` | `created_by` (FK a `auth_user`) | `usr_<id>` si ese usuario se migró; `NULL` si no |
| `code` | `code` + `UNIQUE` | El origen no tenía la restricción en la base |
| `description` | `description` (NOT NULL) | `strip_tags` + colapsar espacios |
| `dai` (`float(10,2)`) | `dai` (`numeric(6,2)`) | Decimal exacto: es un porcentaje de negocio |
| `external_reference` | `external_reference` | |
| `level` | `level` (smallint + CHECK 1..5) | |
| `status_id` | `is_active` (bool) | |
| — | *(índices)* | `parent_id`, `level`, `code`, y GIN de trigramas sobre `arancode_normalizar(...)` |
| — | `ck_tariffs_no_autopadre` | El origen no lo impedía |

### 3.3 `synonyms` → `synonyms`

| Origen | Destino | Transformación |
|---|---|---|
| `id_synonym` | `id` | Se conservan los ids |
| `tariff_id` (nullable) | `tariff_id` (**NOT NULL**, CASCADE) | Un sinónimo sin arancel no significa nada |
| `whodidit_id` | `created_by` | |
| `description` | `description` (NOT NULL) | Limpiada |
| `status_id` | `is_active` | |
| — | `UNIQUE (tariff_id, description)` | 215 duplicados descartados por la migración |

### 3.4 `searches` → `searches`

| Origen | Destino | Transformación |
|---|---|---|
| `id_search` | `id` | |
| `search` | `term` | |
| `type` (int 1/2/3, sin catálogo) | `scope` (enum `search_scope`) | 1→`code`, 2→`synonyms`, 3→`description` |
| — | `results` (int) | **Nuevo.** Convierte la bitácora en información |
| `whodidit_id` | `user_id` (SET NULL) | La bitácora sobrevive a la baja de un usuario |
| `created_at` | `created_at` | |

### 3.5 Tablas que no se migran

| Tabla | Por qué |
|---|---|
| `auth_tokens` | Sesiones vivas del esquema anterior. `sid`, `token_version` y `remember_me` no tienen equivalente en el modelo de better-auth: los usuarios vuelven a iniciar sesión una vez. |
| `migrations` | Estado del migrador de CodeIgniter, una herramienta que ya no se usa. |
| `roles` | Dos filas estáticas detrás de una FK → `CHECK (role IN ('admin','client'))`. |
| `status_catalog` | Dos filas estáticas detrás de una FK → columnas booleanas. |

### 3.6 Lo que el esquema nuevo agrega

- Las **cuatro tablas de better-auth** (`auth_user`, `auth_session`, `auth_account`,
  `auth_verification`) con las columnas del plugin `admin`.
- `pg_trgm` + `unaccent` y la función inmutable **`arancode_normalizar(text)`**, que es la base de los
  índices GIN de búsqueda por subcadena sin acentos.
- Llaves foráneas que **sí se aplican** (MyISAM las declaraba y las ignoraba), con la política elegida
  a mano en cada caso: `SET NULL` para `tariffs.parent_id` (borrar un capítulo no debe borrar sus
  cientos de hijos en silencio) y `CASCADE` para `synonyms.tariff_id`.

---

## 4. Contrato de la API

Prefijo `/api`. Swagger en `/api/docs`. **Autenticación por cookie de sesión**, no por cabecera Bearer.

### Sesión — las sirve better-auth (no aparecen en Swagger)

| Método | Ruta |
|---|---|
| POST | `/api/auth/sign-in/email` |
| POST | `/api/auth/sign-out` |
| GET | `/api/auth/get-session` |
| POST | `/api/auth/admin/create-user` *(plugin admin, requiere rol admin)* |
| POST | `/api/auth/admin/ban-user`, `/api/auth/admin/set-role`, … |

> No aparecen en `/api/docs` porque no pasan por el enrutador de NestJS: las atiende un middleware de
> Express montado antes. Están listadas en la descripción del documento de Swagger.

### Dominio

| Método | Ruta | Rol | Origen |
|---|---|---|---|
| GET | `/api/` | — | *(nuevo: estado + conexión a la base)* |
| GET | `/api/users/me` | sesión | `GET /api/me` |
| GET | `/api/users` | **admin** | *(nuevo)* |
| GET | `/api/tariffs` | sesión | `GET /api/tariffs`, ahora **paginado** |
| GET | `/api/tariffs/search` | sesión | *(la búsqueda pasa del navegador al servidor)* |
| GET | `/api/tariffs/:id` | sesión | *(nuevo)* |
| GET | `/api/tariffs/:id/path` | sesión | *(nuevo: CTE recursivo para abrir el árbol)* |
| POST | `/api/tariffs` | **admin** | `POST /api/tariffs` |
| PUT | `/api/tariffs/:id` | **admin** | `PUT /api/tariffs/:id` |
| DELETE | `/api/tariffs/:id` | **admin** | *(el front lo llamaba y no existía)* |
| POST | `/api/tariffs/:id/synonyms` | **admin** | `POST /api/tariffs/synonyms` |
| DELETE | `/api/tariffs/:id/synonyms/:synonymId` | **admin** | *(nuevo)* |
| POST | `/api/tariffs/import` | **admin** | `TariffsController::import` (sin ruta declarada) |
| POST | `/api/tariffs/import/synonyms` | **admin** | `POST /api/tariffs/import` |
| GET | `/api/searches/missing` | **admin** | *(nuevo: el dato que dice qué sinónimo falta)* |
| GET | `/api/searches/top` | **admin** | *(nuevo)* |
| GET | `/api/searches/daily` | **admin** | *(nuevo: serie para la gráfica del tablero)* |

---

## 5. Cómo se pone en marcha

```bash
pnpm install --frozen-lockfile
cp .env.example .env                 # y edita AUTH_SECRET (mínimo 32 caracteres)

docker compose up -d --wait db       # PostgreSQL desechable
pnpm run db:convertir                 # volcado MySQL -> sql/salida/003-datos.sql
pnpm run db:cargar                    # esquema + datos + índices
pnpm run start:dev                    # http://localhost:3000/api/docs
```

Verificación:

```bash
pnpm run harness:verify               # Nivel A completo
pnpm run test:e2e:docker              # Nivel B contra PostgreSQL real
```

---

## 6. Trabajo pendiente registrado

Estas piezas quedaron **fuera** de la migración base y viven como features `pending` en
`feature_list.json`, con su motivo:

1. **Limpiar los 158 aranceles que son sinónimos disfrazados** (§2.2 del análisis). Es una decisión de
   negocio: hay que confirmar arancel por arancel antes de mover nada.
2. **Corregir el arancel `SIN-CODIGO-8685`** con su código real.
3. **Alta de usuarios desde la aplicación** por las rutas del plugin `admin` (hoy existen en la API,
   pero no hay pantalla).
4. **Restablecimiento de contraseña**, que exige decidir un servicio de correo.
5. **Exportación a Excel** del árbol y de los sinónimos.
