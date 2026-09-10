#!/usr/bin/env node
/**
 * Convierte el volcado MySQL de AranCode al SQL de datos de PostgreSQL de arancode.
 *
 *   pnpm run db:convertir                      # busca ../raulzpxr_arancode.sql
 *   pnpm run db:convertir -- ruta/al/dump.sql  # o la ruta que se le pase
 *
 * Salida: sql/salida/003-datos.sql (ignorado por git: puede traer datos reales) y
 * un informe por consola con lo migrado y lo DESCARTADO, fila por motivo.
 *
 * Por que parsea el archivo y no consulta una base MySQL: no hace falta tener
 * MySQL instalado ni levantar un contenedor para migrar, y el volcado es la unica
 * fuente que existe. Tambien lo hace reejecutable y auditable: la entrada es un
 * archivo de texto y la salida es otro, asi que el diff se puede leer.
 *
 * Seguridad de datos: NO imprime correos, nombres, hashes de contraseña ni
 * descripciones. El informe es solo conteos y codigos de arancel. La salida se
 * escribe en sql/salida/, que .gitignore excluye.
 *
 * El mapeo columna por columna que aplica este script esta documentado en
 * docs/01-plan-migracion.md seccion 3. Si cambia el esquema (sql/001-esquema.sql),
 * cambia aqui en la misma pasada: no hay nada que detecte la desincronizacion.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENTRADA_POR_OMISION = resolve(ROOT, '..', 'raulzpxr_arancode.sql');
const SALIDA = join(ROOT, 'sql', 'salida', '003-datos.sql');

const C = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};
const paso = (m) => console.log(`\n${C.cyan}==> ${m}${C.reset}`);
const ok = (m) => console.log(`${C.green}[OK]${C.reset} ${m}`);
const aviso = (m) => console.log(`${C.yellow}[AVISO]${C.reset} ${m}`);
const fallo = (m) => console.log(`${C.red}[FAIL]${C.reset} ${m}`);

// Motivos por los que una fila del origen no llega a PostgreSQL. Se cuentan y se
// reportan: una migracion que descarta filas en silencio es una migracion que
// nadie puede auditar.
const descartes = [];
const descartar = (tabla, motivo, referencia) => descartes.push({ tabla, motivo, referencia });

// ---------------------------------------------------------------------------
// 1. Lector de INSERT de MySQL
// ---------------------------------------------------------------------------

/**
 * Extrae las sentencias `INSERT INTO \`tabla\` (cols) VALUES (...),(...);` de un
 * volcado y devuelve, por tabla, la lista de columnas y las filas ya tokenizadas.
 *
 * No es un parser de SQL: es un lector del formato que produce mysqldump/phpMyAdmin.
 * Por eso se ancla al patron exacto de esas herramientas en vez de intentar
 * entender SQL arbitrario — un parser a medias falla en silencio sobre la fila
 * 8,000 y produce datos incompletos que pasan por buenos.
 */
function leerInserts(texto) {
  const tablas = new Map();
  // El bloque VALUES puede ocupar miles de lineas; la `s` hace que `.` cruce
  // saltos de linea y el `;` final ancla el fin de la sentencia.
  const re = /INSERT INTO `([a-z_]+)`\s*\(([^)]*)\)\s*VALUES\s*(.*?);\s*(?:\r?\n)/gis;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const [, tabla, colsCrudas, valores] = m;
    const columnas = colsCrudas.split(',').map((c) => c.trim().replace(/`/g, ''));
    if (!tablas.has(tabla)) tablas.set(tabla, { columnas, filas: [] });
    const destino = tablas.get(tabla);
    for (const fila of tokenizarFilas(valores)) {
      destino.filas.push(Object.fromEntries(columnas.map((c, i) => [c, fila[i] ?? null])));
    }
  }
  return tablas;
}

/**
 * Parte un bloque `(1,'a',NULL),(2,'b',3)` en arreglos de valores ya
 * desescapados. Hay que recorrerlo caracter por caracter y no partir por coma:
 * las descripciones de los aranceles contienen comas, parentesis y apostrofos
 * escapados ("ANIMALES VIVOS, EXCEPTO LOS DE LA PARTIDA 01.06").
 *
 * Desescapa las secuencias que emite mysqldump: \' \" \\ \n \r \t \0 \Z, y el
 * apostrofo duplicado ''.
 */
function tokenizarFilas(bloque) {
  const filas = [];
  let i = 0;
  const n = bloque.length;

  while (i < n) {
    // Avanza hasta el parentesis que abre la siguiente fila.
    while (i < n && bloque[i] !== '(') i++;
    if (i >= n) break;
    i++; // consume '('

    const valores = [];
    let actual = '';
    let enCadena = false;

    while (i < n) {
      const ch = bloque[i];

      if (enCadena) {
        if (ch === '\\') {
          const sig = bloque[i + 1];
          const mapa = {
            n: '\n',
            r: '\r',
            t: '\t',
            0: '\0',
            Z: '\x1a',
            b: '\b',
            "'": "'",
            '"': '"',
            '\\': '\\',
            '%': '\\%',
            _: '\\_',
          };
          actual += Object.hasOwn(mapa, sig) ? mapa[sig] : sig;
          i += 2;
          continue;
        }
        if (ch === "'") {
          // '' dentro de una cadena es un apostrofo literal.
          if (bloque[i + 1] === "'") {
            actual += "'";
            i += 2;
            continue;
          }
          enCadena = false;
          i++;
          continue;
        }
        actual += ch;
        i++;
        continue;
      }

      if (ch === "'") {
        enCadena = true;
        actual = actual === null ? '' : actual;
        i++;
        continue;
      }
      if (ch === ',') {
        valores.push(normalizarToken(actual));
        actual = '';
        i++;
        continue;
      }
      if (ch === ')') {
        valores.push(normalizarToken(actual));
        i++;
        break;
      }
      actual += ch;
      i++;
    }

    if (valores.length > 0) filas.push(valores);
  }

  return filas;
}

/**
 * Convierte un token crudo en su valor: NULL -> null, lo demas -> string.
 * Todo se maneja como cadena y se convierte al escribir el SQL de salida; asi el
 * script no pierde precision en los numeros (dai, ids grandes) por pasar por
 * `Number`.
 */
function normalizarToken(token) {
  const t = token.trim();
  if (t === '') return null;
  if (t.toUpperCase() === 'NULL') return null;
  return token;
}

// ---------------------------------------------------------------------------
// 2. Escritura de literales PostgreSQL
// ---------------------------------------------------------------------------

/**
 * Literal de texto para PostgreSQL con standard_conforming_strings activo (el
 * valor por omision desde 9.1): el apostrofo se duplica y la contrabarra es un
 * caracter normal. NO se usa la sintaxis E'...' a proposito: con ella habria que
 * volver a escapar las contrabarras que acabamos de desescapar del origen.
 */
const txt = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return 'NULL';
  const s = String(v).trim();
  // Se valida en vez de confiar: un valor no numerico que llegue como literal
  // desnudo al SQL de salida es una inyeccion o un error de parseo, y en los dos
  // casos hay que verlo aqui, no en psql.
  if (!/^-?\d+(\.\d+)?$/.test(s)) return 'NULL';
  return s;
};

const bool = (v) => (v ? 'true' : 'false');

/**
 * `datetime` de MySQL -> `timestamptz` de PostgreSQL.
 *
 * El origen guarda hora local sin zona (MyISAM, `datetime`). Se etiqueta
 * explicitamente como UTC en vez de dejar que PostgreSQL le aplique el TimeZone
 * de la sesion: sin la etiqueta, la misma carga produce fechas distintas segun la
 * maquina que la corre, y eso es exactamente el tipo de diferencia que nadie
 * revisa. Si mas adelante se confirma que el origen guardaba America/Mexico_City,
 * se cambia AQUI y se recarga: las fechas se desplazan 6 horas.
 */
const fecha = (v) => {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v).trim();
  if (s === '' || s.startsWith('0000-00-00')) return 'NULL';
  return `'${s.replace(/'/g, "''")}+00'::timestamptz`;
};

// ---------------------------------------------------------------------------
// 3. Transformaciones de dominio
// ---------------------------------------------------------------------------

/**
 * `roles` del origen (Admin=1, Client=2) -> texto del CHECK de auth_user.
 * Cualquier otro id se trata como 'client': el rol menos privilegiado. Elevar a
 * admin por un id desconocido seria un fallo de seguridad silencioso.
 */
const rol = (roleId) => (String(roleId).trim() === '1' ? 'admin' : 'client');

/** `status_catalog` (active=1, inactive=2) -> booleano. */
const activo = (statusId) => String(statusId).trim() === '1';

/**
 * `status_catalog` de un USUARIO -> la bandera `banned` del plugin admin de
 * better-auth (invertida respecto a `activo`).
 *
 * No se migra a una columna propia `isActive`: `banned` es la que la libreria
 * hace cumplir al iniciar sesion. Con una columna propia, dar de baja a un
 * usuario dependeria de que alguien recordara consultarla en cada punto de
 * entrada. El origen la consultaba en un solo `if` de AuthController::login.
 */
const vetado = (statusId) => !activo(statusId);

/**
 * Normaliza el prefijo del hash bcrypt de PHP.
 *
 * PHP `password_hash` emite `$2y$`; la libreria `bcrypt` de Node emite y espera
 * `$2a$` o `$2b$`. Los tres son el MISMO algoritmo con el mismo costo — 2y
 * existe solo por un parche historico de PHP — asi que reetiquetar el prefijo
 * conserva la contraseña del usuario. Sin este cambio, bcrypt.compare rechaza
 * todos los hashes migrados y el sintoma es "contraseña incorrecta", no un error:
 * se ve como si los usuarios hubieran olvidado su clave.
 */
function normalizarBcrypt(hash) {
  if (hash === null || hash === undefined) return null;
  const s = String(hash);
  if (s.startsWith('$2y$')) return `$2b$${s.slice(4)}`;
  return s;
}

/** Limpia una descripcion: quita etiquetas HTML y colapsa espacios. */
function limpiarDescripcion(v) {
  if (v === null || v === undefined) return null;
  return String(v)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `searches.type` (1/2/3) -> el enum search_scope. */
const alcance = (type) => {
  switch (String(type).trim()) {
    case '1':
      return 'code';
    case '2':
      return 'synonyms';
    case '3':
      return 'description';
    default:
      return null;
  }
};

// ---------------------------------------------------------------------------
// 4. Generador de INSERT por lotes
// ---------------------------------------------------------------------------

const TAMANO_LOTE = 500;

/**
 * Un INSERT multi-fila por cada lote. No una sentencia por fila: 11,340
 * sentencias sueltas tardan minutos contra los segundos que tarda por lotes.
 * Tampoco un solo INSERT gigante: un error en una fila haria ilegible el
 * mensaje de PostgreSQL, que reporta la sentencia completa.
 */
function insertPorLotes(tabla, columnas, filas) {
  if (filas.length === 0) return `-- ${tabla}: sin filas que migrar.\n`;
  const cols = columnas.join(', ');
  const partes = [];
  for (let i = 0; i < filas.length; i += TAMANO_LOTE) {
    const lote = filas.slice(i, i + TAMANO_LOTE);
    partes.push(
      `INSERT INTO ${tabla} (${cols}) VALUES\n${lote.map((f) => `  (${f})`).join(',\n')};`,
    );
  }
  return `${partes.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// 5. Programa
// ---------------------------------------------------------------------------

const rutaEntrada = process.argv[2] ? resolve(process.argv[2]) : ENTRADA_POR_OMISION;

console.log(`${C.cyan}== mysql-a-postgres.mjs - convertidor del volcado de AranCode ==${C.reset}`);
console.log(`${C.gray}Entrada: ${rutaEntrada}${C.reset}`);
console.log(`${C.gray}Salida:  ${SALIDA}${C.reset}`);

if (!existsSync(rutaEntrada)) {
  fallo(`No existe el volcado: ${rutaEntrada}`);
  console.log(
    `${C.gray}Pasa la ruta como argumento: pnpm run db:convertir -- ruta/al/volcado.sql${C.reset}`,
  );
  process.exit(1);
}

paso('Leyendo el volcado');
const texto = readFileSync(rutaEntrada, 'utf8');
const tablas = leerInserts(texto);
ok(
  `Tablas con datos en el volcado: ${[...tablas.entries()]
    .map(([t, v]) => `${t}=${v.filas.length}`)
    .join(', ')}`,
);

const filasDe = (t) => tablas.get(t)?.filas ?? [];

// --- 5.1 Usuarios -> auth_user + auth_account ------------------------------
paso('Convirtiendo usuarios (users -> auth_user + auth_account)');
const usuarios = [];
const cuentas = [];
const idsUsuario = new Set();

for (const u of filasDe('users')) {
  const idOrigen = String(u.id_user ?? '').trim();
  if (idOrigen === '') {
    descartar('users', 'sin id_user', '(fila sin identificador)');
    continue;
  }
  const id = `usr_${idOrigen}`;
  if (u.email === null || String(u.email).trim() === '') {
    descartar('users', 'sin correo: better-auth lo exige como identidad', id);
    continue;
  }
  const hash = normalizarBcrypt(u.password);
  if (hash === null) {
    descartar('users', 'sin hash de contraseña: no podria iniciar sesion', id);
    continue;
  }

  idsUsuario.add(id);
  // `.map(trim)` antes de unir, no solo al final: el origen trae espacios
  // sobrantes dentro de firstname ("John " + "Doe" daba "John  Doe" con dos
  // espacios, que es lo que se veria en el saludo de la aplicacion).
  const nombre =
    [u.firstname, u.lastname]
      .map((p) => (p === null || p === undefined ? '' : String(p).trim()))
      .filter((p) => p !== '')
      .join(' ') || String(u.username ?? '').trim();

  usuarios.push(
    [
      txt(id),
      txt(nombre),
      txt(String(u.email).trim().toLowerCase()),
      // emailVerified en true: son cuentas que ya operaban en el sistema
      // anterior. En false, y con requireEmailVerification activo, ninguna
      // podria entrar hasta recibir un correo que nadie va a mandar.
      'true',
      txt(u.username === null ? null : String(u.username).trim()),
      txt(rol(u.role_id)),
      bool(vetado(u.status_id)),
      // banReason: queda escrito para que quien vea al usuario vetado sepa que
      // no fue una sancion, fue el estado con el que llego de la migracion.
      activo(u.status_id) ? 'NULL' : txt('Inactivo en el sistema anterior'),
      fecha(u.created_at),
      fecha(u.updated_at),
    ].join(', '),
  );

  cuentas.push(
    [
      txt(`acc_${idOrigen}`),
      // accountId = el propio id del usuario: es lo que better-auth guarda para
      // el proveedor 'credential' (no hay identificador externo que registrar).
      txt(id),
      txt('credential'),
      txt(id),
      txt(hash),
      fecha(u.created_at),
      fecha(u.updated_at),
    ].join(', '),
  );
}
ok(`${usuarios.length} usuario(s) con su credencial.`);

/** Autor de un registro, solo si ese usuario llego a migrarse. */
const autor = (idOrigen) => {
  const id = `usr_${String(idOrigen ?? '').trim()}`;
  return idsUsuario.has(id) ? txt(id) : 'NULL';
};

// --- 5.2 Aranceles ---------------------------------------------------------
paso('Convirtiendo aranceles (tariffs -> tariffs)');
const aranceles = [];
const jerarquia = []; // [idHijo, idPadre] para el segundo paso
const idsArancel = new Set();
// Aranceles que llegaron sin codigo y entraron con marcador: hay que corregirlos
// a mano y el informe los nombra uno por uno.
const codigosFaltantes = [];

for (const t of filasDe('tariffs')) {
  const id = String(t.id_tariff ?? '').trim();
  let code = String(t.code ?? '').trim();
  if (id === '') {
    descartar('tariffs', 'sin id', '(fila sin identificador)');
    continue;
  }
  if (code === '') {
    // Defecto real del dato de origen, no del parser: el volcado trae al menos
    // una fila con el codigo en blanco (el arancel 8685, editado el 2025-11-13,
    // quedo con code = '' conservando descripcion, padre, DAI, nivel y 4
    // sinonimos).
    //
    // No se descarta y no se adivina el codigo. Se migra con un marcador
    // evidente: descartarla perderia tambien sus sinonimos, y deducir el codigo
    // de los hermanos seria inventar un dato de negocio que nadie confirmo.
    // Con el marcador la fila entra, sus sinonimos sobreviven, y el hueco se ve
    // en la aplicacion para que alguien lo corrija con el dato correcto.
    code = `SIN-CODIGO-${id}`;
    codigosFaltantes.push(id);
  }
  const descripcion = limpiarDescripcion(t.description);
  if (descripcion === null || descripcion === '') {
    descartar('tariffs', 'sin descripcion (la columna es NOT NULL)', code);
    continue;
  }
  const nivel = Number(String(t.level ?? '').trim());
  if (!Number.isInteger(nivel) || nivel < 1 || nivel > 5) {
    descartar('tariffs', `nivel fuera del rango 1-5 (${String(t.level)})`, code);
    continue;
  }

  idsArancel.add(id);
  aranceles.push(
    [
      id,
      // parent_id entra NULL y se asigna en un segundo paso (ver 5.5): la llave
      // foranea es auto-referencial y se valida fila por fila, asi que insertar
      // un hijo antes de su padre falla. Ordenar por nivel funcionaria mientras
      // el dato este bien; el segundo paso funciona SIEMPRE, y ademas deja los
      // padres inexistentes en NULL en lugar de abortar la carga completa.
      'NULL',
      txt(code),
      txt(descripcion),
      num(t.dai),
      txt(t.external_reference === null ? null : String(t.external_reference).trim()),
      String(nivel),
      bool(activo(t.status_id)),
      autor(t.id_whodidit),
      fecha(t.created_at),
      fecha(t.updated_at),
    ].join(', '),
  );

  const padre = String(t.parent_id ?? '').trim();
  if (padre !== '' && padre !== id) jerarquia.push([id, padre]);
}

// Padres que no existen: se reportan y el hijo queda en la raiz. En el origen no
// habia llave foranea real (MyISAM las declara y no las aplica), asi que estos
// casos son posibles.
const jerarquiaValida = [];
for (const [hijo, padre] of jerarquia) {
  if (idsArancel.has(padre)) jerarquiaValida.push([hijo, padre]);
  else
    descartar(
      'tariffs.parent_id',
      `el padre ${padre} no existe; el arancel queda en la raiz`,
      hijo,
    );
}
ok(`${aranceles.length} arancel(es), ${jerarquiaValida.length} con padre valido.`);

// --- 5.3 Sinonimos ---------------------------------------------------------
paso('Convirtiendo sinonimos (synonyms -> synonyms)');
const sinonimos = [];
const vistos = new Set(); // "tariff_id|descripcion normalizada"

for (const s of filasDe('synonyms')) {
  const id = String(s.id_synonym ?? '').trim();
  const tariffId = String(s.tariff_id ?? '').trim();
  if (id === '') {
    descartar('synonyms', 'sin id', '(fila sin identificador)');
    continue;
  }
  if (tariffId === '') {
    // La columna pasa a NOT NULL: un sinonimo sin arancel es una fila que la
    // busqueda encuentra y no puede resolver.
    descartar('synonyms', 'sin tariff_id (la columna pasa a NOT NULL)', id);
    continue;
  }
  if (!idsArancel.has(tariffId)) {
    descartar('synonyms', `su arancel ${tariffId} no se migro`, id);
    continue;
  }
  const descripcion = limpiarDescripcion(s.description);
  if (descripcion === null || descripcion === '') {
    descartar('synonyms', 'sin descripcion (la columna es NOT NULL)', id);
    continue;
  }
  // El esquema nuevo agrega UNIQUE (tariff_id, description); el origen no lo
  // tenia. Sin esta deduplicacion la carga aborta en la primera repeticion.
  const llave = `${tariffId}|${descripcion.toLowerCase()}`;
  if (vistos.has(llave)) {
    descartar('synonyms', `duplicado de (tariff_id ${tariffId}, misma descripcion)`, id);
    continue;
  }
  vistos.add(llave);

  sinonimos.push(
    [
      id,
      tariffId,
      txt(descripcion),
      bool(activo(s.status_id)),
      autor(s.whodidit_id),
      fecha(s.created_at),
      fecha(s.updated_at),
    ].join(', '),
  );
}
ok(`${sinonimos.length} sinonimo(s).`);

// --- 5.4 Busquedas ---------------------------------------------------------
paso('Convirtiendo bitacora de busquedas (searches -> searches)');
const busquedas = [];
for (const b of filasDe('searches')) {
  const id = String(b.id_search ?? '').trim();
  const termino = b.search === null ? null : String(b.search).trim();
  if (id === '' || termino === null || termino === '') {
    descartar('searches', 'sin id o sin termino', id || '(sin id)');
    continue;
  }
  const scope = alcance(b.type);
  if (scope === null) {
    descartar('searches', `type ${String(b.type)} no corresponde a ningun alcance conocido`, id);
    continue;
  }
  busquedas.push(
    [
      id,
      txt(termino),
      `${txt(scope)}::search_scope`,
      // `results` no existia en el origen: la bitacora vieja no sabe cuantos
      // resultados devolvio cada busqueda. Entra en 0 y solo las busquedas
      // nuevas traen el dato real.
      '0',
      autor(b.whodidit_id),
      fecha(b.created_at),
    ].join(', '),
  );
}
ok(`${busquedas.length} busqueda(s).`);

// --- 5.5 Armado del archivo ------------------------------------------------
paso('Generando el SQL de datos');

const partes = [];
partes.push(`-- =============================================================================
-- arancode - Datos migrados desde el volcado MySQL de AranCode
-- =============================================================================
-- GENERADO por scripts/migracion/mysql-a-postgres.mjs. No lo edites a mano: la
-- siguiente corrida lo sobreescribe. Si algo esta mal, arregla el script.
--
-- Origen:  ${rutaEntrada}
-- Fecha:   ${new Date().toISOString()}
--
-- Requiere sql/001-esquema.sql ya aplicado. Se ejecuta dentro de UNA transaccion:
-- si algo falla, no queda una base a medias.
--
-- Tablas del origen que NO se migran, y por que:
--   auth_tokens  sesiones vivas del esquema anterior. better-auth tiene su propio
--                modelo de sesion (auth_session) y no puede leer esas filas: sid,
--                token_version y remember_me no tienen equivalente. Los usuarios
--                vuelven a iniciar sesion una vez.
--   migrations   bitacora del migrador de CodeIgniter. Es estado de una
--                herramienta que ya no se usa.
--   roles        se normaliza a auth_user.role (CHECK admin/client).
--   status_catalog  se normaliza a las columnas booleanas is_active / "isActive".
-- =============================================================================

BEGIN;

-- Reejecutable: vacia lo que este script escribe antes de volver a escribirlo.
-- TRUNCATE ... CASCADE y no DELETE: reinicia tambien las secuencias, que es lo
-- que permite volver a insertar con los ids del origen.
-- NO toca auth_session ni auth_verification: si alguien tiene sesion abierta
-- mientras se recargan los aranceles, no hay motivo para cerrarsela.
TRUNCATE TABLE searches, synonyms, tariffs RESTART IDENTITY CASCADE;
TRUNCATE TABLE auth_account, auth_user RESTART IDENTITY CASCADE;
`);

partes.push(`
-- -----------------------------------------------------------------------------
-- Usuarios (${usuarios.length})
-- -----------------------------------------------------------------------------`);
partes.push(
  insertPorLotes(
    'auth_user',
    [
      'id',
      'name',
      'email',
      '"emailVerified"',
      'username',
      'role',
      'banned',
      '"banReason"',
      '"createdAt"',
      '"updatedAt"',
    ],
    usuarios,
  ),
);

partes.push(`
-- -----------------------------------------------------------------------------
-- Credenciales (${cuentas.length}). El hash viene del origen con el prefijo
-- reetiquetado de 2y (PHP) a 2b (Node): es el mismo bcrypt con el mismo costo.
-- -----------------------------------------------------------------------------`);
partes.push(
  insertPorLotes(
    'auth_account',
    ['id', '"accountId"', '"providerId"', '"userId"', 'password', '"createdAt"', '"updatedAt"'],
    cuentas,
  ),
);

partes.push(`
-- -----------------------------------------------------------------------------
-- Aranceles (${aranceles.length}), con parent_id en NULL. Se conservan los ids del
-- origen: es lo que hace que parent_id y synonyms.tariff_id sigan apuntando a
-- donde apuntaban, y deja rastreable cada fila hasta el volcado.
-- -----------------------------------------------------------------------------`);
partes.push(
  insertPorLotes(
    'tariffs',
    [
      'id',
      'parent_id',
      'code',
      'description',
      'dai',
      'external_reference',
      'level',
      'is_active',
      'created_by',
      'created_at',
      'updated_at',
    ],
    aranceles,
  ),
);

partes.push(`
-- -----------------------------------------------------------------------------
-- Jerarquia (${jerarquiaValida.length}): segundo paso, ya con todos los padres en la
-- tabla. Un solo UPDATE ... FROM (VALUES ...) en vez de ${jerarquiaValida.length}
-- sentencias sueltas.
-- -----------------------------------------------------------------------------`);
if (jerarquiaValida.length > 0) {
  for (let i = 0; i < jerarquiaValida.length; i += TAMANO_LOTE) {
    const lote = jerarquiaValida.slice(i, i + TAMANO_LOTE);
    partes.push(
      `UPDATE tariffs AS t SET parent_id = v.padre
FROM (VALUES
${lote.map(([h, p]) => `  (${h}::bigint, ${p}::bigint)`).join(',\n')}
) AS v(hijo, padre)
WHERE t.id = v.hijo;\n`,
    );
  }
} else {
  partes.push('-- Sin jerarquia que asignar.\n');
}

partes.push(`
-- -----------------------------------------------------------------------------
-- Sinonimos (${sinonimos.length})
-- -----------------------------------------------------------------------------`);
partes.push(
  insertPorLotes(
    'synonyms',
    ['id', 'tariff_id', 'description', 'is_active', 'created_by', 'created_at', 'updated_at'],
    sinonimos,
  ),
);

partes.push(`
-- -----------------------------------------------------------------------------
-- Bitacora de busquedas (${busquedas.length})
-- -----------------------------------------------------------------------------`);
partes.push(
  insertPorLotes(
    'searches',
    ['id', 'term', 'scope', 'results', 'user_id', 'created_at'],
    busquedas,
  ),
);

partes.push(`
-- -----------------------------------------------------------------------------
-- Secuencias
-- -----------------------------------------------------------------------------
-- Obligatorio: se insertaron ids explicitos, asi que la secuencia sigue en 1 y el
-- primer alta desde la aplicacion chocaria con la llave primaria. El sintoma
-- seria un 500 al crear el primer arancel, con la carga aparentemente correcta.
SELECT setval(pg_get_serial_sequence('tariffs', 'id'),  COALESCE((SELECT MAX(id) FROM tariffs),  1));
SELECT setval(pg_get_serial_sequence('synonyms', 'id'), COALESCE((SELECT MAX(id) FROM synonyms), 1));
SELECT setval(pg_get_serial_sequence('searches', 'id'), COALESCE((SELECT MAX(id) FROM searches), 1));

COMMIT;

-- Despues de esto: psql -f sql/002-indices-busqueda.sql
`);

mkdirSync(dirname(SALIDA), { recursive: true });
writeFileSync(SALIDA, partes.join('\n'), 'utf8');
ok(`Escrito ${SALIDA}`);

// --- 5.6 Informe -----------------------------------------------------------
paso('Informe');
console.log(`  auth_user           ${usuarios.length}`);
console.log(`  auth_account        ${cuentas.length}`);
console.log(`  tariffs             ${aranceles.length}`);
console.log(`  tariffs.parent_id   ${jerarquiaValida.length}`);
console.log(`  synonyms            ${sinonimos.length}`);
console.log(`  searches            ${busquedas.length}`);

if (codigosFaltantes.length > 0) {
  aviso(
    `${codigosFaltantes.length} arancel(es) venian con el codigo en blanco y entraron con marcador ` +
      `SIN-CODIGO-<id>: ${codigosFaltantes.join(', ')}. Corrigelos en la aplicacion con su codigo real ` +
      '(el marcador es unico y de 20 caracteres o menos, asi que no rompe la restriccion).',
  );
}

if (descartes.length === 0) {
  ok('Ninguna fila descartada.');
} else {
  const porMotivo = new Map();
  for (const d of descartes) {
    const llave = `${d.tabla}: ${d.motivo}`;
    if (!porMotivo.has(llave)) porMotivo.set(llave, []);
    porMotivo.get(llave).push(d.referencia);
  }
  aviso(`${descartes.length} fila(s) descartada(s), agrupadas por motivo:`);
  for (const [motivo, refs] of porMotivo) {
    const muestra = refs.slice(0, 8).join(', ');
    const resto = refs.length > 8 ? ` ... y ${refs.length - 8} mas` : '';
    console.log(`  ${C.yellow}-${C.reset} ${motivo} (${refs.length}): ${muestra}${resto}`);
  }
  console.log(
    `${C.gray}Cada descarte es una decision del script, no un error: revisa que estes de acuerdo\n` +
      `con todas antes de cargar. El detalle de cada regla esta en el codigo, junto al descarte.${C.reset}`,
  );
}

console.log('');
ok('Conversion terminada. Carga con: pnpm run db:cargar');
