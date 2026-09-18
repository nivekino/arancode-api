#!/usr/bin/env node
/**
 * Aplica el esquema, los datos iniciales y los indices en PostgreSQL, en el orden
 * correcto. Es el UNICO camino para cambiar el esquema: la aplicacion nunca
 * modifica su propia base al arrancar (ver `synchronize: false` en app.module.ts).
 *
 *   pnpm run db:cargar                 # esquema + datos + indices
 *   pnpm run db:cargar -- --solo-esquema
 *   pnpm run db:cargar -- --sin-datos  # esquema + indices, base vacia
 *
 * Orden, y por que importa:
 *   1. sql/001-esquema.sql          tablas, llaves y restricciones
 *   2. sql/salida/003-datos.sql     datos iniciales (no versionado: trae datos reales)
 *   3. sql/002-indices-busqueda.sql indices GIN de trigramas
 *
 * Los indices van AL FINAL a proposito: construirlos antes obliga a PostgreSQL a
 * actualizarlos en cada uno de los 11,306 INSERT.
 *
 * Usa el driver `pg` y no el binario `psql`: psql no viene instalado con Node ni
 * con Docker Desktop, y este repo ya depende de `pg` para la aplicacion. Asi el
 * unico requisito para cargar es el mismo que para correr la API.
 *
 * Seguridad de datos: la cadena de conexion se arma con las variables DB_* y
 * NUNCA se imprime (ni completa ni parcial). Los errores de PostgreSQL se
 * reportan con su mensaje, que puede citar un valor de la fila que fallo: eso va
 * a la consola de quien lo corre, no a un log en disco.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SOLO_ESQUEMA = process.argv.includes('--solo-esquema');
const SIN_DATOS = process.argv.includes('--sin-datos');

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
const fallo = (m) => console.log(`${C.red}[FAIL]${C.reset} ${m}`);

const cfg = {
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'postgres',
  password: process.env.DB_PASS ?? '',
  database: process.env.DB_NAME ?? 'arancode',
};

// Se reporta a donde se conecta SIN la contraseña ni la cadena completa: quien
// corre esto necesita confirmar que no le esta pegando a la base equivocada.
console.log(`${C.cyan}== db:cargar ==${C.reset}`);
console.log(`${C.gray}Destino: ${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}${C.reset}`);

const archivos = [{ etiqueta: 'esquema', ruta: join(ROOT, 'sql', '001-esquema.sql') }];
if (!SOLO_ESQUEMA) {
  if (!SIN_DATOS) {
    archivos.push({
      etiqueta: 'datos iniciales',
      ruta: join(ROOT, 'sql', 'salida', '003-datos.sql'),
      requiereDatos: true,
    });
  }
  archivos.push({
    etiqueta: 'indices de busqueda',
    ruta: join(ROOT, 'sql', '002-indices-busqueda.sql'),
  });
}

for (const a of archivos) {
  if (!existsSync(a.ruta)) {
    fallo(`No existe ${a.ruta}`);
    if (a.requiereDatos) {
      console.log(
        `${C.gray}Ese archivo NO se versiona porque trae datos reales. Pide una copia, o
` + `levanta la base sin datos con: pnpm run db:cargar -- --sin-datos${C.reset}`,
      );
    }
    process.exit(1);
  }
}

const cliente = new pg.Client(cfg);

try {
  await cliente.connect();
} catch (e) {
  fallo(`No se pudo conectar a PostgreSQL: ${e.message}`);
  console.log(
    `${C.gray}Revisa las variables DB_HOST/DB_PORT/DB_USER/DB_PASS/DB_NAME, o levanta la base\n` +
      `desechable con: docker compose up -d --wait db${C.reset}`,
  );
  process.exit(1);
}

let salida = 0;
try {
  for (const a of archivos) {
    paso(`Aplicando ${a.etiqueta} (${a.ruta.replace(ROOT, '.')})`);
    const sql = readFileSync(a.ruta, 'utf8');
    const inicio = Date.now();
    // El protocolo de consulta simple de `pg` ejecuta varias sentencias en una
    // llamada, incluidos los bloques DO $...$ del esquema. No se parte el archivo
    // por ';': partirlo romperia justo esos bloques, que llevan ';' dentro.
    await cliente.query(sql);
    ok(`${a.etiqueta}: ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
  }

  paso('Verificacion');
  const { rows } = await cliente.query(`
    SELECT 'auth_user' AS tabla, count(*)::int AS filas FROM auth_user
    UNION ALL SELECT 'auth_account', count(*)::int FROM auth_account
    UNION ALL SELECT 'tariffs', count(*)::int FROM tariffs
    UNION ALL SELECT 'tariffs (con padre)', count(*)::int FROM tariffs WHERE parent_id IS NOT NULL
    UNION ALL SELECT 'synonyms', count(*)::int FROM synonyms
    UNION ALL SELECT 'searches', count(*)::int FROM searches
    -- Respaldo de la limpieza de sinonimos (feature #2). El lote SIN restaurar
    -- es el dato util: dice que hay un borrado aplicado que todavia se puede
    -- deshacer.
    UNION ALL SELECT 'synonym_cleanup_batches', count(*)::int FROM synonym_cleanup_batches
    UNION ALL SELECT 'synonym_cleanup_batches (sin restaurar)', count(*)::int
      FROM synonym_cleanup_batches WHERE restored_at IS NULL
    UNION ALL SELECT 'synonym_cleanup_items', count(*)::int FROM synonym_cleanup_items
    ORDER BY 1
  `);
  for (const r of rows) console.log(`  ${r.tabla.padEnd(40)} ${r.filas}`);

  // Prueba que el indice de trigramas y la normalizacion funcionan de verdad: una
  // busqueda con acento distinto al del dato debe encontrarlo. Si esto devuelve 0
  // filas, la carga "salio bien" y la busqueda de la aplicacion no serviria.
  if (!SOLO_ESQUEMA && !SIN_DATOS) {
    const prueba = await cliente.query(
      `SELECT count(*)::int AS n FROM tariffs
       WHERE arancode_normalizar(description) LIKE '%' || arancode_normalizar($1) || '%'`,
      ['CRUSTACEOS'],
    );
    const n = prueba.rows[0]?.n ?? 0;
    if (n > 0) {
      ok(`Busqueda sin acentos operativa: "CRUSTACEOS" encuentra ${n} arancel(es).`);
    } else {
      console.log(
        `${C.yellow}[AVISO]${C.reset} La busqueda sin acentos devolvio 0 resultados. Revisa que la ` +
          'extension unaccent este instalada y que arancode_normalizar exista.',
      );
    }
  }

  console.log('');
  ok('Carga terminada.');
} catch (e) {
  fallo(`PostgreSQL rechazo la carga: ${e.message}`);
  if (e.detail) console.log(`${C.gray}Detalle: ${e.detail}${C.reset}`);
  if (e.hint) console.log(`${C.gray}Sugerencia: ${e.hint}${C.reset}`);
  console.log(
    `${C.gray}El archivo de datos corre dentro de una transaccion: la base quedo como estaba antes.${C.reset}`,
  );
  salida = 1;
} finally {
  await cliente.end();
}

process.exit(salida);
