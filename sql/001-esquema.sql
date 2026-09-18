-- =============================================================================
-- arancode - Esquema PostgreSQL
-- =============================================================================
-- Este archivo es la fuente de verdad del esquema: la aplicacion NUNCA lo
-- modifica al arrancar (`synchronize: false`). Se aplica con
-- `pnpm run db:cargar -- --solo-esquema`.
--
-- Dos convenciones de nombres CONVIVEN a proposito y no es un descuido:
--
--   * Tablas `auth_*` con columnas en camelCase entre comillas: son de better-auth.
--     La libreria consulta por esos nombres exactos (verificado en
--     @better-auth/core/dist/db/get-tables.mjs). Renombrar "userId" a user_id
--     rompe el login sin romper ninguna consulta propia: la libreria arma su SQL
--     sola. Los nombres de TABLA si se pueden elegir (`modelName`), y se eligen con
--     prefijo `auth_` porque `user` y `session` son palabras reservadas en
--     PostgreSQL y obligarian a citarlas en cada consulta manual.
--
--   * Tablas de dominio en snake_case: son nuestras y las consulta TypeORM, que
--     cita todos los identificadores.
--
-- Ejecucion:
--   psql -f sql/001-esquema.sql -d arancode
--   psql -f sql/salida/003-datos.sql -d arancode      (lo genera pnpm run db:convertir)
--   psql -f sql/002-indices-busqueda.sql -d arancode
--
-- Idempotente: se puede volver a correr sobre una base ya creada.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Extensiones
-- -----------------------------------------------------------------------------
-- pg_trgm: indices de similitud para la busqueda por ILIKE sobre codigo,
--          descripcion y sinonimos (002-indices-busqueda.sql).
-- unaccent: la busqueda del front normaliza acentos antes de consultar
--          ("PESCADOS Y CRUSTACEOS" debe encontrar "CRUSTACEOS" con acento). Sin
--          esta extension esa normalizacion tendria que hacerse en JavaScript
--          sobre los 11,340 registros, o no funcionaria del lado del servidor.
-- El esquema va EXPLICITO: `arancode_normalizar()` de abajo califica el
-- diccionario como `public.unaccent`, y esa calificacion solo es correcta si la
-- extension esta de verdad en `public`. Sin `WITH SCHEMA` se instalaria en el
-- primer esquema del search_path de quien corra el archivo.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

-- -----------------------------------------------------------------------------
-- Normalizacion de texto para busqueda
-- -----------------------------------------------------------------------------
-- unaccent() con un solo argumento NO es IMMUTABLE (depende del diccionario
-- activo en la sesion), asi que PostgreSQL la rechaza dentro de un indice. La
-- forma documentada de obtener una llamada inmutable es pasar el diccionario
-- explicito por regdictionary; este envoltorio lo hace y ademas baja a
-- minusculas, que es la misma normalizacion que aplica el cliente.
--
-- Si se cambia esta funcion hay que RECONSTRUIR los indices que la usan: el
-- indice guarda el resultado, no la llamada.
--
-- ⚠️ El diccionario y la funcion van CALIFICADOS con `public.`, y no es adorno.
-- `CREATE INDEX` evalua la expresion con el search_path reducido a `pg_catalog`
-- — una proteccion de PostgreSQL contra el secuestro de search_path —, asi que
-- un `'unaccent'::regdictionary` sin calificar no resuelve y el indice falla con
-- `text search dictionary "unaccent" does not exist ... during inlining`.
-- Lo enganoso es que la funcion SI funciona en una sesion normal, donde el
-- search_path incluye `public`: el fallo aparece solo al crear el indice.
-- Medido en el Nivel B el 2026-09-10; ver docs/verifications.md seccion 5.
CREATE OR REPLACE FUNCTION arancode_normalizar(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS 'SELECT lower(public.unaccent(''public.unaccent''::regdictionary, txt))';

-- =============================================================================
-- 1. Autenticacion (better-auth)
-- =============================================================================

-- Usuarios.
--
-- Tres grupos de columnas, con tres dueños distintos:
--   * nucleo de better-auth: id, name, email, "emailVerified", image, fechas.
--   * plugin `admin` de better-auth: role, banned, "banReason", "banExpires".
--     Los declara el plugin (verificado en better-auth/dist/plugins/admin/
--     schema.mjs) y los marca `input: false`, asi que un cliente NO puede
--     enviarlos al darse de alta — que es lo que impide que alguien se registre
--     con role 'admin'.
--   * additionalFields propios: username.
--
-- `id` es TEXT porque better-auth genera sus propios identificadores. Los
-- usuarios cargados con datos iniciales llevan el prefijo `usr_`, lo que hace la
-- carga reejecutable y deja rastreable de donde vino cada registro.
--
-- NO hay columna `isActive`. El estado activo/inactivo vive en `banned`, que es
-- la bandera que el plugin `admin` **hace cumplir**: un
-- usuario con banned = true no inicia sesion porque lo rechaza la libreria. Una
-- columna propia `isActive` solo funcionaria mientras alguien recordara
-- consultarla en CADA punto de entrada — y el dia que se olvidara, un usuario
-- dado de baja seguiria entrando sin que nada fallara.
CREATE TABLE IF NOT EXISTS auth_user (
  id              text        PRIMARY KEY,
  name            text        NOT NULL,
  email           text        NOT NULL,
  "emailVerified" boolean     NOT NULL DEFAULT false,
  image           text,
  username        text,
  role            text        NOT NULL DEFAULT 'client',
  banned          boolean     NOT NULL DEFAULT false,
  "banReason"     text,
  "banExpires"    timestamptz,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),
  "updatedAt"     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_user_email    UNIQUE (email),
  CONSTRAINT uq_auth_user_username UNIQUE (username),
  -- Los roles viven en un CHECK y no en una tabla `roles` con dos filas
  -- estaticas detras de una llave foranea: un CHECK dice lo mismo sin un JOIN
  -- por consulta.
  --
  -- Los valores tienen que coincidir con `defaultRole` y `adminRoles` de la
  -- configuracion del plugin admin (src/auth/auth.config.ts). El plugin usa
  -- 'user' por omision; aqui es 'client', que es el nombre del dominio.
  CONSTRAINT ck_auth_user_role     CHECK (role IN ('admin', 'client'))
);

-- Sesiones. NO lleva columnas propias de expiracion, revocacion, renovacion ni
-- `last_seen`: todo eso lo maneja better-auth por su cuenta, y una columna
-- paralela que nadie hace cumplir es peor que no tenerla.
--
-- Revocar una sesion = borrar la fila (o dejar que expire). No hay bandera
-- `revoked`: better-auth no la consulta, y una bandera que nadie lee es una
-- sesion viva que se cree cerrada.
CREATE TABLE IF NOT EXISTS auth_session (
  id               text        PRIMARY KEY,
  "expiresAt"      timestamptz NOT NULL,
  token            text        NOT NULL,
  "ipAddress"      text,
  "userAgent"      text,
  "userId"         text        NOT NULL,
  -- Del plugin `admin`: queda poblada cuando un administrador esta operando la
  -- sesion de otro usuario. Es la columna que permite distinguir una accion
  -- hecha por su dueño de una hecha en su nombre.
  "impersonatedBy" text,
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  "updatedAt"      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_session_token UNIQUE (token),
  CONSTRAINT fk_auth_session_user  FOREIGN KEY ("userId")
    REFERENCES auth_user (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_auth_session_user    ON auth_session ("userId");
CREATE INDEX IF NOT EXISTS idx_auth_session_expires ON auth_session ("expiresAt");

-- Credenciales y proveedores. Con correo y contraseña, better-auth guarda el
-- hash en `password` con "providerId" = 'credential'.
--
-- El hash de los usuarios que ya existen es bcrypt (prefijo 2y), NO el scrypt
-- que better-auth usa por omision. Por eso auth.config.ts declara
-- emailAndPassword.password.hash / .verify con bcrypt. Si esa configuracion se
-- quita, esos usuarios dejan de poder entrar y el sintoma es "contraseña
-- incorrecta", no un error.
CREATE TABLE IF NOT EXISTS auth_account (
  id                      text        PRIMARY KEY,
  "accountId"             text        NOT NULL,
  "providerId"            text        NOT NULL,
  "userId"                text        NOT NULL,
  "accessToken"           text,
  "refreshToken"          text,
  "idToken"               text,
  "accessTokenExpiresAt"  timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope                   text,
  password                text,
  "createdAt"             timestamptz NOT NULL DEFAULT now(),
  "updatedAt"             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_auth_account_user FOREIGN KEY ("userId")
    REFERENCES auth_user (id) ON DELETE CASCADE,
  CONSTRAINT uq_auth_account_provider UNIQUE ("providerId", "accountId")
);

CREATE INDEX IF NOT EXISTS idx_auth_account_user ON auth_account ("userId");

-- Tokens de verificacion y de restablecimiento de contraseña.
CREATE TABLE IF NOT EXISTS auth_verification (
  id           text        PRIMARY KEY,
  identifier   text        NOT NULL,
  value        text        NOT NULL,
  "expiresAt"  timestamptz NOT NULL,
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  "updatedAt"  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_verification_identifier
  ON auth_verification (identifier);

-- =============================================================================
-- 2. Dominio: el arancel
-- =============================================================================

-- Aranceles. Arbol de 5 niveles con auto-referencia:
--
--   nivel 1  Capitulo     '01'            2 digitos      -> '01'
--   nivel 2  Partida      '0101'          3 o 4 digitos  -> '01.01'
--   nivel 3  Subpartida   '010121'        5 o 6 digitos  -> '0101.21'
--   nivel 4  Arancel      '01012100'      7 u 8 digitos  -> '0101.21.00'
--   nivel 5  Arancel      '01012100000'   9 a 11 digitos -> '0101.21.00.000'
--
-- `code` se guarda YA formateado con puntos y es la llave de negocio: la
-- unicidad va sobre el, no sobre el id, y la impone la BASE. Validarla en el
-- controlador con un SELECT previo no protege contra dos altas simultaneas.
--
-- `level` es redundante con la longitud de `code`, y se conserva a proposito:
-- indexarlo permite listar un nivel completo sin recorrer los 11,340 registros
-- calculando longitudes. El CHECK evita que salga del rango valido.
CREATE TABLE IF NOT EXISTS tariffs (
  id                 bigserial   PRIMARY KEY,
  parent_id          bigint,
  code               varchar(20) NOT NULL,
  description        text        NOT NULL,
  -- Derecho Arancelario a la Importacion, en porcentaje. `numeric`, no `float`:
  -- un porcentaje es un valor exacto de negocio y `float` no lo representa.
  dai                numeric(6, 2),
  external_reference varchar(100),
  level              smallint    NOT NULL,
  is_active          boolean     NOT NULL DEFAULT true,
  created_by         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tariffs_code   UNIQUE (code),
  CONSTRAINT ck_tariffs_level  CHECK (level BETWEEN 1 AND 5),
  -- ON DELETE SET NULL y no CASCADE: borrar un capitulo NO debe borrar en
  -- silencio sus cientos de aranceles hijos. Quedan huerfanos y visibles, que es
  -- un problema que se puede ver y arreglar.
  CONSTRAINT fk_tariffs_parent FOREIGN KEY (parent_id)
    REFERENCES tariffs (id) ON DELETE SET NULL,
  CONSTRAINT fk_tariffs_author FOREIGN KEY (created_by)
    REFERENCES auth_user (id) ON DELETE SET NULL,
  -- Un arancel no puede ser su propio padre.
  CONSTRAINT ck_tariffs_no_autopadre CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX IF NOT EXISTS idx_tariffs_parent ON tariffs (parent_id);
CREATE INDEX IF NOT EXISTS idx_tariffs_level  ON tariffs (level);
-- El listado del arbol siempre ordena por code: este indice lo cubre.
CREATE INDEX IF NOT EXISTS idx_tariffs_code   ON tariffs (code);

-- Sinonimos: terminos comerciales con los que la gente busca un arancel
-- ("Cafe molido sin descafeinar" -> 0901.21.00). Son el corazon de la busqueda.
--
-- `tariff_id` es NOT NULL: un sinonimo sin arancel no significa nada — es una
-- fila que la busqueda encuentra y no puede resolver.
CREATE TABLE IF NOT EXISTS synonyms (
  id          bigserial   PRIMARY KEY,
  tariff_id   bigint      NOT NULL,
  description text        NOT NULL,
  is_active   boolean     NOT NULL DEFAULT true,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- CASCADE si: un sinonimo no existe sin su arancel.
  CONSTRAINT fk_synonyms_tariff FOREIGN KEY (tariff_id)
    REFERENCES tariffs (id) ON DELETE CASCADE,
  CONSTRAINT fk_synonyms_author FOREIGN KEY (created_by)
    REFERENCES auth_user (id) ON DELETE SET NULL,
  -- El mismo termino dos veces en el mismo arancel es ruido en el resultado.
  CONSTRAINT uq_synonyms_tariff_desc UNIQUE (tariff_id, description)
);

CREATE INDEX IF NOT EXISTS idx_synonyms_tariff ON synonyms (tariff_id);

-- Bitacora de busquedas. Sustituye a `searches` (columnas `search`, `type` int,
-- `whodidit_id`).
--
-- `type` era un entero sin catalogo (1/2/3) cuyo significado vivia solo en el
-- JavaScript del front (with_code / with_synonyms / with_description). Aqui es un
-- enum con nombre: el dato dice lo que significa sin abrir el front.
--
-- `CREATE TYPE` no admite `IF NOT EXISTS`, y este archivo promete ser
-- reejecutable: de ahi el bloque DO. Sin el, la segunda corrida aborta con
-- "type already exists" y, bajo `psql -v ON_ERROR_STOP=1`, se lleva consigo todo
-- lo que venia despues.
DO $bloque$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'search_scope') THEN
    CREATE TYPE search_scope AS ENUM ('code', 'synonyms', 'description');
  END IF;
END
$bloque$;

CREATE TABLE IF NOT EXISTS searches (
  id         bigserial    PRIMARY KEY,
  term       text         NOT NULL,
  scope      search_scope NOT NULL,
  -- Cuantos resultados devolvio. Es el dato que convierte la bitacora en
  -- informacion: una busqueda con 0 resultados es un sinonimo que hace falta.
  results    integer      NOT NULL DEFAULT 0,
  user_id    text,
  created_at timestamptz  NOT NULL DEFAULT now(),
  -- SET NULL: la bitacora sobrevive al alta y baja de usuarios.
  CONSTRAINT fk_searches_user FOREIGN KEY (user_id)
    REFERENCES auth_user (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_searches_created ON searches (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_searches_user    ON searches (user_id);

-- =============================================================================
-- 3. Respaldo de la limpieza de aranceles que eran textos de sinonimo
-- =============================================================================
-- Feature #2. La operacion BORRA filas de `tariffs`, asi que su respaldo vive en
-- la misma base y se escribe DENTRO de la misma transaccion que el cambio: o
-- existen los dos, o no existe ninguno. Esa es la propiedad que ningun archivo
-- en disco puede dar.
--
-- No sustituye al volcado fisico previo (`pg_dump`), que es la red de seguridad
-- externa y se toma y se VERIFICA antes de tocar la base real.

CREATE TABLE IF NOT EXISTS synonym_cleanup_batches (
  id          text        PRIMARY KEY,          -- lo genera la aplicacion (randomUUID)
  applied_at  timestamptz NOT NULL DEFAULT now(),
  applied_by  text,
  restored_at timestamptz,                      -- no nulo = el lote ya se deshizo
  items       integer     NOT NULL DEFAULT 0,
  -- Conteos ANTES y DESPUES: el informe de lo que paso sobrevive al proceso y se
  -- puede auditar dias despues.
  counts      jsonb       NOT NULL,
  -- SET NULL: el respaldo sobrevive a la baja del administrador que lo aplico.
  -- `auth_user` es tabla de better-auth y NO participa de las transacciones de
  -- TypeORM: aqui solo se guarda el id que ya traia la sesion.
  CONSTRAINT fk_cleanup_batch_author FOREIGN KEY (applied_by)
    REFERENCES auth_user (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS synonym_cleanup_items (
  id                 bigserial PRIMARY KEY,
  batch_id           text      NOT NULL,
  -- Id ORIGINAL del arancel borrado. Va deliberadamente SIN llave foranea a
  -- `tariffs`: la fila a la que apunta YA NO EXISTE cuando el respaldo se lee, y
  -- ese es justo el punto. Una FK aqui haria el respaldo imposible. No la
  -- agregues "para arreglarlo".
  tariff_id          bigint    NOT NULL,
  target_tariff_id   bigint    NOT NULL,
  -- La fila completa + sus sinonimos + sus hijos con su parent_id previo. Es
  -- jsonb y no columnas sueltas porque guarda tres formas distintas y porque un
  -- respaldo debe sobrevivir a que `tariffs` gane una columna. No lleva datos
  -- personales: codigos, descripciones de arancel e ids opacos.
  snapshot           jsonb     NOT NULL,
  -- El sinonimo insertado en el arancel destino, o NULL si el termino ya existia
  -- y se omitio por duplicado.
  created_synonym_id bigint,
  CONSTRAINT fk_cleanup_item_batch FOREIGN KEY (batch_id)
    REFERENCES synonym_cleanup_batches (id) ON DELETE CASCADE,
  CONSTRAINT uq_cleanup_item UNIQUE (batch_id, tariff_id)
);

CREATE INDEX IF NOT EXISTS idx_cleanup_items_batch ON synonym_cleanup_items (batch_id);

-- =============================================================================
-- Nota sobre `updated_at`
-- =============================================================================
-- No hay trigger que lo mantenga: lo escribe TypeORM con @UpdateDateColumn, y la
-- carga de datos iniciales lo escribe explicito. Un trigger sobreescribiria con
-- now() la fecha historica de cada fila, borrando cuando se modifico realmente
-- cada arancel.
--
-- Consecuencia a tener presente: un UPDATE hecho a mano por psql NO actualiza
-- `updated_at`. Es el precio de conservar las fechas reales.
-- =============================================================================
