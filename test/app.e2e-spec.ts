import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { BETTER_AUTH, BCRYPT_SALT_ROUNDS, type Auth } from '../src/auth/auth.config';
import * as bcrypt from 'bcrypt';

/**
 * Suite de **Nivel B**: comportamiento contra PostgreSQL real.
 *
 * Prueba lo que el Nivel A no puede alcanzar por construccion, porque corre con
 * mocks (ver docs/verifications.md seccion 1):
 *
 *   B2  El ciclo completo de sesion de better-auth: alta de cookie, peticion
 *       autenticada, cierre. Que `iat < lastToken` rechace en un mock no prueba
 *       que una cookie real sirva.
 *   B3  El hash bcrypt con prefijo `$2y$` contra el login real. Es la prueba que
 *       dice si los 8 usuarios existentes pueden entrar.
 *   B5  El envoltorio estandar y el 401 de los guards en la cadena real de
 *       Express, con el interceptor y el filtro globales puestos.
 *   B6  La autorizacion por rol: un cliente NO puede escribir.
 *   B7  El esquema: que las tablas y la funcion `arancode_normalizar` existan y
 *       que la busqueda sin acentos funcione de verdad.
 *
 * Se OMITE (skip) sin las variables `DB_*`: asi `pnpm run test:e2e` no falla en
 * una maquina sin base, y a la vez no finge haber probado nada.
 *
 * Siembra y borra sus propios datos, con un prefijo propio, para no depender de
 * datos previos ni dejar basura. NUNCA se apunta a una base con datos reales:
 * usa el PostgreSQL desechable de compose.yaml (`pnpm run test:e2e:docker`).
 */
const hayBase = Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.AUTH_SECRET);
const describeSiHayBase = hayBase ? describe : describe.skip;

/** Prefijo de los datos de prueba, para poder borrarlos sin tocar nada mas. */
const PREFIJO = 'e2e-arancode';
const CORREO = `${PREFIJO}@example.test`;
const CLAVE = 'clave-de-prueba-e2e';
const CODIGO_ARANCEL = '99';
/** Prefijo de los aranceles que siembra la suite de la limpieza de sinonimos. */
const CODIGO_LIMPIEZA = '9901.11.00.';

describeSiHayBase('arancode API (Nivel B, PostgreSQL real)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  // `Server` de node:http y no `ReturnType<getHttpServer>`: NestJS declara ese
  // metodo devolviendo `any`, y con `any` cada llamada a `request(servidor)`
  // dispara `no-unsafe-argument` — el `any` se propagaria por toda la suite.
  let servidor: Server;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();

    // Se replica el arranque de main.ts, incluido el ORDEN del middleware: el
    // handler de better-auth antes de los parsers de cuerpo. Sin ese orden la
    // suite probaria una aplicacion distinta de la que se despliega — y el login
    // es justo lo que ese orden afecta.
    app = modulo.createNestApplication<NestExpressApplication>({ bodyParser: false });
    const auth = app.get<Auth>(BETTER_AUTH);
    const expressApp = app as unknown as NestExpressApplication;
    expressApp.enableCors({ origin: true, credentials: true });
    expressApp.use('/api/auth', toNodeHandler(auth));
    expressApp.use(express.json());
    app.setGlobalPrefix('api');
    await app.init();

    // `getHttpServer()` esta declarado devolviendo `any`. La asercion acota ese
    // `any` a esta linea en vez de dejarlo entrar como tipo del `servidor`.
    servidor = app.getHttpServer() as Server;
    dataSource = app.get(DataSource);

    await sembrar();
  });

  afterAll(async () => {
    if (hayBase) {
      await limpiar();
      await app.close();
    }
  });

  /**
   * Crea el usuario de prueba escribiendo el hash bcrypt DIRECTAMENTE, con
   * prefijo `$2y$`.
   *
   * Es la parte que hace que esta suite pruebe los hashes que ya existen en la
   * base y no solo la libreria: si el usuario se creara por el handler de
   * better-auth, el hash seria el que la libreria genera y el caso B3 no
   * probaria nada.
   */
  async function sembrar(): Promise<void> {
    await limpiar();

    const hash = await bcrypt.hash(CLAVE, BCRYPT_SALT_ROUNDS);
    const hashEstiloPhp = `$2y$${hash.slice(4)}`;

    await dataSource.query(
      `INSERT INTO auth_user (id, name, email, "emailVerified", username, role, banned)
       VALUES ($1, $2, $3, true, $4, 'admin', false)`,
      [`${PREFIJO}-admin`, 'Admin e2e', CORREO, `${PREFIJO}-admin`],
    );
    await dataSource.query(
      `INSERT INTO auth_account (id, "accountId", "providerId", "userId", password)
       VALUES ($1, $2, 'credential', $2, $3)`,
      [`${PREFIJO}-cuenta`, `${PREFIJO}-admin`, hashEstiloPhp],
    );
    await dataSource.query(
      `INSERT INTO auth_user (id, name, email, "emailVerified", username, role, banned)
       VALUES ($1, $2, $3, true, $4, 'client', false)`,
      [`${PREFIJO}-cliente`, 'Cliente e2e', `cliente-${CORREO}`, `${PREFIJO}-cliente`],
    );
    await dataSource.query(
      `INSERT INTO auth_account (id, "accountId", "providerId", "userId", password)
       VALUES ($1, $2, 'credential', $2, $3)`,
      [`${PREFIJO}-cuenta-cliente`, `${PREFIJO}-cliente`, hashEstiloPhp],
    );
    await dataSource.query(
      `INSERT INTO tariffs (code, description, level, is_active)
       VALUES ($1, 'CAPITULO DE PRUEBA E2E CON ACENTOS: CRUSTÁCEOS', 1, true)`,
      [CODIGO_ARANCEL],
    );
  }

  async function limpiar(): Promise<void> {
    // Criterios explicitos y acotados al prefijo. Un DELETE sin WHERE sobre una
    // base con los 11,306 aranceles reales seria irreversible.
    await dataSource.query('DELETE FROM searches WHERE term LIKE $1', [`${PREFIJO}%`]);
    // Los lotes de respaldo de la feature #2. El bloque DO los borra SOLO si las
    // tablas existen: sin `pnpm run db:cargar -- --solo-esquema` aplicado, un
    // DELETE directo tumbaria la suite entera con "relation does not exist".
    await dataSource.query(`
      DO $limpieza$
      BEGIN
        IF to_regclass('public.synonym_cleanup_batches') IS NOT NULL THEN
          DELETE FROM synonym_cleanup_batches WHERE applied_by LIKE '${PREFIJO}%';
        END IF;
      END
      $limpieza$;
    `);
    await dataSource.query('DELETE FROM tariffs WHERE code LIKE $1', [`${CODIGO_LIMPIEZA}%`]);
    await dataSource.query('DELETE FROM tariffs WHERE code = $1', [CODIGO_ARANCEL]);
    await dataSource.query('DELETE FROM auth_user WHERE id LIKE $1', [`${PREFIJO}%`]);
  }

  /** Inicia sesion y devuelve la cabecera Cookie para las peticiones siguientes. */
  async function iniciarSesion(correo: string): Promise<string> {
    const respuesta = await request(servidor)
      .post('/api/auth/sign-in/email')
      .send({ email: correo, password: CLAVE });

    const cookies = respuesta.headers['set-cookie'];
    const lista = Array.isArray(cookies) ? cookies : [cookies].filter(Boolean);
    return lista.map((c) => String(c).split(';')[0]).join('; ');
  }

  describe('B7 - esquema y estado', () => {
    it('GET /api/ reporta la base como up, con el envoltorio estandar', async () => {
      const respuesta = await request(servidor).get('/api/').expect(200);

      expect(respuesta.body).toMatchObject({
        statusCode: 200,
        message: 'OK',
        isError: false,
        resource: { database: 'up', service: 'arancode-api' },
      });
    });

    it('la funcion arancode_normalizar existe y encuentra sin acentos', async () => {
      // Si esto falla, la carga "salio bien" y la busqueda de la aplicacion no
      // sirve: el indice de trigramas se construye sobre esta funcion.
      const filas = await dataSource.query<{ n: string }[]>(
        `SELECT count(*)::text AS n FROM tariffs
         WHERE arancode_normalizar(description) LIKE '%' || arancode_normalizar($1) || '%'`,
        ['CRUSTACEOS'],
      );
      expect(Number(filas[0]?.n ?? 0)).toBeGreaterThan(0);
    });

    it('las cuatro tablas de better-auth existen con los nombres que la libreria consulta', async () => {
      const filas = await dataSource.query<{ table_name: string }[]>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name LIKE 'auth_%' ORDER BY table_name`,
      );
      expect(filas.map((f) => f.table_name)).toEqual([
        'auth_account',
        'auth_session',
        'auth_user',
        'auth_verification',
      ]);
    });
  });

  describe('B5 - guards y formato de respuesta en la cadena real', () => {
    it('un endpoint protegido responde 401 sin cookie, con el formato estandar de error', async () => {
      const respuesta = await request(servidor).get('/api/users/me').expect(401);

      expect(respuesta.body).toMatchObject({ statusCode: 401, isError: true });
    });

    it('el 401 no filtra detalle interno en el mensaje', async () => {
      const respuesta = await request(servidor).get('/api/tariffs').expect(401);

      expect(JSON.stringify(respuesta.body)).not.toContain('postgres');
    });
  });

  describe('B3 - hash bcrypt con prefijo 2y', () => {
    /**
     * El caso que decide si los 8 usuarios existentes pueden entrar: el usuario
     * tiene un hash con prefijo `$2y$` escrito directo en la base, como los
     * suyos. Si `emailAndPassword.password.verify` de auth.config.ts se quitara,
     * este login fallaria con "contraseña incorrecta" — no con un error.
     */
    it('un usuario con hash $2y$ puede iniciar sesion', async () => {
      const respuesta = await request(servidor)
        .post('/api/auth/sign-in/email')
        .send({ email: CORREO, password: CLAVE });

      expect(respuesta.status).toBe(200);
      expect(respuesta.headers['set-cookie']).toBeDefined();
    });

    it('rechaza la contraseña equivocada del mismo usuario', async () => {
      const respuesta = await request(servidor)
        .post('/api/auth/sign-in/email')
        .send({ email: CORREO, password: 'clave-equivocada' });

      expect(respuesta.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe('B2 - ciclo de sesion completo', () => {
    it('con la cookie de sesion, GET /api/users/me devuelve el perfil sin datos de mas', async () => {
      const cookie = await iniciarSesion(CORREO);

      const respuesta = await request(servidor)
        .get('/api/users/me')
        .set('Cookie', cookie)
        .expect(200);

      const perfil = respuesta.body as { resource: Record<string, unknown> };
      expect(perfil.resource).toMatchObject({ email: CORREO, role: 'admin' });
      expect(perfil.resource).not.toHaveProperty('banned');
      expect(JSON.stringify(perfil)).not.toContain('$2');
    });

    it('tras cerrar sesion, la misma cookie ya no autentica', async () => {
      const cookie = await iniciarSesion(CORREO);
      const cierre = await request(servidor).post('/api/auth/sign-out').set('Cookie', cookie);
      expect(cierre.status).toBe(200);

      const despues = await request(servidor).get('/api/users/me').set('Cookie', cookie);
      expect(despues.status).toBe(401);
    });
  });

  describe('B6 - autorizacion por rol', () => {
    /**
     * Comprobar la sesion NO es comprobar el rol. Sin la segunda, cualquier
     * usuario autenticado puede dar de alta aranceles o subir un Excel que
     * reescribe la tabla.
     */
    it('un cliente autenticado NO puede dar de alta un arancel', async () => {
      const cookie = await iniciarSesion(`cliente-${CORREO}`);

      const respuesta = await request(servidor)
        .post('/api/tariffs')
        .set('Cookie', cookie)
        .send({ code: '98', description: 'Intento de un cliente' });

      expect(respuesta.status).toBe(403);
    });

    it('un administrador si puede, y el arancel queda con su nivel deducido del codigo', async () => {
      const cookie = await iniciarSesion(CORREO);
      const codigo = '9801.11.00.000';

      const respuesta = await request(servidor)
        .post('/api/tariffs')
        .set('Cookie', cookie)
        .send({ code: '980111', description: 'Alta desde la suite e2e' });

      expect(respuesta.status).toBe(201);
      const cuerpo = respuesta.body as { resource: { code: string; level: number } };
      expect(cuerpo.resource.code).toBe('9801.11');
      expect(cuerpo.resource.level).toBe(3);

      await dataSource.query('DELETE FROM tariffs WHERE code IN ($1, $2)', ['9801.11', codigo]);
    });
  });

  /**
   * B11-B13 de `progress/design_exportacion_a_excel.md` §5, la feature #6.
   *
   * Las 29 pruebas de Nivel A de la exportacion corren con el `DataSource`
   * simulado: demuestran el formato del archivo y la paginacion, y por
   * construccion NO pueden demostrar nada de lo de aqui — que la cadena real de
   * Express no envuelve el binario, que el rol se hace cumplir de verdad, y que
   * el archivo producido vuelve a entrar por el importador sin crear ni perder
   * filas.
   */
  describe('B11-B13 - exportacion a Excel contra la base real', () => {
    const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    async function contarFilas(consulta: string): Promise<number> {
      const filas = await dataSource.query<{ n: string }[]>(consulta);
      return Number(filas[0]?.n ?? 0);
    }

    async function exportar(cookie: string): Promise<Buffer> {
      const respuesta = await request(servidor)
        .get('/api/tariffs/export')
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      return respuesta.body as Buffer;
    }

    /**
     * B13. T20 solo prueba que el decorador `@Roles(Admin)` esta puesto; que se
     * haga cumplir depende de la cadena `SessionGuard -> RolesGuard` completa.
     */
    it('B13: un cliente autenticado NO puede exportar el catalogo', async () => {
      const cookie = await iniciarSesion(`cliente-${CORREO}`);

      const respuesta = await request(servidor).get('/api/tariffs/export').set('Cookie', cookie);

      expect(respuesta.status).toBe(403);
    });

    /**
     * B12. El `ResponseInterceptor` global envuelve TODA respuesta exitosa. Si
     * alguien le agregara `passthrough: true` al `@Res()` del controlador, el
     * .xlsx saldria dentro de `resource` como JSON y esto lo delata: los dos
     * primeros bytes de un .xlsx son la firma `PK` de un zip.
     */
    it('B12: el cuerpo es el zip del .xlsx, sin el envoltorio estandar', async () => {
      const cookie = await iniciarSesion(CORREO);

      const respuesta = await request(servidor)
        .get('/api/tariffs/export')
        .set('Cookie', cookie)
        .responseType('blob')
        .expect(200);
      const cuerpo = respuesta.body as Buffer;

      expect(cuerpo.subarray(0, 2).toString('latin1')).toBe('PK');
      expect(String(respuesta.headers['content-type'])).toContain(MIME_XLSX);
      expect(String(respuesta.headers['content-disposition'])).toMatch(
        /^attachment; filename="arancode-[\x20-\x7e]+\.xlsx"$/,
      );
    });

    /**
     * B11. **Es el criterio 2 de `acceptance` entero:** el archivo exportado se
     * vuelve a subir tal cual por los dos endpoints de importacion y el catalogo
     * queda igual — ni una fila creada, ni una perdida.
     *
     * Es lo que ningun mock puede demostrar: aqui participan las dos hojas del
     * libro real, la seleccion de hoja por nombre, la deduplicacion por
     * `(code, description)` en modo sinonimos y el `UNIQUE (tariff_id,
     * description)` de la base.
     */
    it('B11: reimportar el archivo exportado no crea ni pierde ningun registro', async () => {
      const cookie = await iniciarSesion(CORREO);
      await dataSource.query(
        `INSERT INTO synonyms (tariff_id, description, is_active)
         SELECT t.id, $2, true FROM tariffs t WHERE t.code = $1
         ON CONFLICT DO NOTHING`,
        [CODIGO_ARANCEL, `${PREFIJO}-sinonimo`],
      );

      const archivo = await exportar(cookie);
      const arancelesAntes = await contarFilas('SELECT count(*)::text AS n FROM tariffs');
      const sinonimosAntes = await contarFilas('SELECT count(*)::text AS n FROM synonyms');

      const importacion = await request(servidor)
        .post('/api/tariffs/import')
        .set('Cookie', cookie)
        .attach('file', archivo, { filename: 'arancode.xlsx', contentType: MIME_XLSX })
        .expect(201);
      const importacionSinonimos = await request(servidor)
        .post('/api/tariffs/import/synonyms')
        .set('Cookie', cookie)
        .attach('file', archivo, { filename: 'arancode.xlsx', contentType: MIME_XLSX })
        .expect(201);

      const aranceles = importacion.body as { resource: { arancelesCreados: number } };
      const sinonimos = importacionSinonimos.body as { resource: { sinonimosCreados: number } };
      expect(aranceles.resource.arancelesCreados).toBe(0);
      expect(sinonimos.resource.sinonimosCreados).toBe(0);
      expect(await contarFilas('SELECT count(*)::text AS n FROM tariffs')).toBe(arancelesAntes);
      expect(await contarFilas('SELECT count(*)::text AS n FROM synonyms')).toBe(sinonimosAntes);
    });
  });

  /**
   * B-C1, B-C3 y B-C4 de `progress/design_limpiar_aranceles_que_son_sinonimos.md`
   * §5 y §8.2, la feature #2.
   *
   * Las 23 pruebas de Nivel A de la limpieza corren con la transaccion simulada:
   * fijan el ORDEN de los pasos y la aritmetica de los conteos, y por
   * construccion NO pueden demostrar nada de lo de aqui — que
   * `fk_synonyms_tariff ON DELETE CASCADE` no se lleve los terminos, que
   * `fk_tariffs_parent ON DELETE SET NULL` no deje hijos huerfanos, que el
   * `SELECT ... FOR UPDATE` serialice, ni que el respaldo restaurado devuelva la
   * base al estado exacto anterior.
   *
   * ⚠️ Corre contra el PostgreSQL **desechable** de `compose.yaml`
   * (`pnpm run test:e2e:docker`), que nace vacio y siembra su propio par
   * nivel 5 -> nivel 5. **Nunca contra la base con los datos reales.** La
   * medicion de los 158 candidatos reales y el tamaño de cada cubo son la
   * ejecucion MANUAL del caso B-C1 sobre la base real, en solo lectura, y estan
   * declarados como pendientes en
   * `progress/impl_limpiar_aranceles_que_son_sinonimos.md`.
   *
   * Precondicion: `pnpm run db:cargar -- --solo-esquema` aplicado, con las tablas
   * `synonym_cleanup_batches` y `synonym_cleanup_items` creadas.
   */
  describe('B-C1, B-C3 y B-C4 - limpieza de aranceles que son sinonimos', () => {
    const CODIGO_DESTINO = `${CODIGO_LIMPIEZA}000`;
    const CODIGO_CANDIDATO = `${CODIGO_LIMPIEZA}001`;
    const TERMINO_CANDIDATO = `${PREFIJO}-termino-del-candidato`;
    const TERMINO_PROPIO = `${PREFIJO}-termino-propio`;
    const TERMINO_PREVIO = `${PREFIJO}-termino-previo-del-destino`;

    interface ParSembrado {
      candidatoId: string;
      destinoId: string;
    }

    async function contar(consulta: string, parametros: unknown[] = []): Promise<number> {
      const filas = await dataSource.query<{ n: string }[]>(consulta, parametros);
      return Number(filas[0]?.n ?? 0);
    }

    /**
     * Siembra la relacion nivel 5 -> nivel 5 con SQL directo, y no por la API, a
     * proposito: la API de hoy **no puede** crear una relacion asi
     * (`codigosAncestros` corta con `nivelAncestro >= nivel`). Ese es justo el
     * hallazgo que sostiene el diseño, y sembrarla a mano es la unica forma de
     * reproducir el dato irregular.
     */
    async function sembrarPar(): Promise<ParSembrado> {
      await dataSource.query('DELETE FROM tariffs WHERE code LIKE $1', [`${CODIGO_LIMPIEZA}%`]);

      const destino = await dataSource.query<{ id: string }[]>(
        `INSERT INTO tariffs (code, description, level, is_active)
         VALUES ($1, 'ARANCEL REAL DE LA SUITE E2E', 5, true) RETURNING id`,
        [CODIGO_DESTINO],
      );
      const destinoId = String(destino[0]?.id);

      const candidato = await dataSource.query<{ id: string }[]>(
        `INSERT INTO tariffs (code, description, level, is_active, parent_id)
         VALUES ($1, $2, 5, true, $3) RETURNING id`,
        [CODIGO_CANDIDATO, TERMINO_CANDIDATO, destinoId],
      );
      const candidatoId = String(candidato[0]?.id);

      await dataSource.query(
        `INSERT INTO synonyms (tariff_id, description, is_active) VALUES ($1, $2, true)`,
        [destinoId, TERMINO_PREVIO],
      );
      await dataSource.query(
        `INSERT INTO synonyms (tariff_id, description, is_active) VALUES ($1, $2, true)`,
        [candidatoId, TERMINO_PROPIO],
      );

      return { candidatoId, destinoId };
    }

    it('B-C1: el informe contra la base real lista los 158 candidatos y reporta su clasificacion', async () => {
      const { candidatoId, destinoId } = await sembrarPar();
      const cookie = await iniciarSesion(CORREO);

      const respuesta = await request(servidor)
        .get('/api/tariffs/synonym-candidates')
        .query({ take: 500, skip: 0 })
        .set('Cookie', cookie)
        .expect(200);

      const cuerpo = respuesta.body as {
        resource: {
          items: { id: string; parentId: string; code: string; description: string }[];
          summary: { total: number; byBucket: { A: number; B: number; C: number; D: number } };
        };
      };
      const sembrado = cuerpo.resource.items.find((i) => i.id === candidatoId);

      // Contra la base REAL este mismo informe debe listar los 158 y su
      // `summary.total` debe ser 158: esa medicion es el caso manual B-C1 y es la
      // que responde "cuantos requieren decision individual". Aqui, sobre la base
      // desechable, se prueba que el informe encuentra la relacion irregular, la
      // reporta con su padre y la clasifica.
      expect(sembrado).toMatchObject({
        parentId: destinoId,
        code: CODIGO_CANDIDATO,
        description: TERMINO_CANDIDATO,
      });
      expect(cuerpo.resource.summary.total).toBeGreaterThanOrEqual(1);
      expect(cuerpo.resource.summary.byBucket.B).toBeGreaterThanOrEqual(1);
    });

    it('B-C3: aplicar y restaurar contra PostgreSQL real deja los conteos exactamente como estaban', async () => {
      const { candidatoId, destinoId } = await sembrarPar();
      const cookie = await iniciarSesion(CORREO);

      const arancelesAntes = await contar('SELECT count(*)::text AS n FROM tariffs');
      const sinonimosAntes = await contar('SELECT count(*)::text AS n FROM synonyms');

      const aplicacion = await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        // `confirmed` es obligatorio con `dryRun: false` (feature #7): son los
        // conteos que el ensayo devuelve. Aqui no hay choque de sinonimos, asi
        // que no se borra ninguna fila de `synonyms` y se retira un arancel.
        .send({
          items: [{ tariffId: candidatoId, targetTariffId: destinoId }],
          dryRun: false,
          confirmed: { synonymRowsToDelete: 0, tariffsToRemove: 1 },
        })
        .expect(200);
      const lote = aplicacion.body as { resource: { batchId: string } };

      expect(await contar('SELECT count(*)::text AS n FROM tariffs')).toBe(arancelesAntes - 1);

      await request(servidor)
        .post('/api/tariffs/synonym-candidates/rollback')
        .set('Cookie', cookie)
        .send({ batchId: lote.resource.batchId })
        .expect(200);

      expect(await contar('SELECT count(*)::text AS n FROM tariffs')).toBe(arancelesAntes);
      expect(await contar('SELECT count(*)::text AS n FROM synonyms')).toBe(sinonimosAntes);
      expect(
        await contar('SELECT count(*)::text AS n FROM tariffs WHERE id = $1', [candidatoId]),
      ).toBe(1);
    });

    it('B-C4: tras aplicar contra la base real, ningun sinonimo previo del destino desaparecio', async () => {
      const { candidatoId, destinoId } = await sembrarPar();
      const cookie = await iniciarSesion(CORREO);

      await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        // `confirmed` es obligatorio con `dryRun: false` (feature #7): son los
        // conteos que el ensayo devuelve. Aqui no hay choque de sinonimos, asi
        // que no se borra ninguna fila de `synonyms` y se retira un arancel.
        .send({
          items: [{ tariffId: candidatoId, targetTariffId: destinoId }],
          dryRun: false,
          confirmed: { synonymRowsToDelete: 0, tariffsToRemove: 1 },
        })
        .expect(200);

      const terminos = await dataSource.query<{ description: string }[]>(
        'SELECT description FROM synonyms WHERE tariff_id = $1 ORDER BY description',
        [destinoId],
      );

      // El CASCADE de `fk_synonyms_tariff` se habria llevado TERMINO_PROPIO en
      // silencio si el borrado ocurriera antes de la reasignacion.
      expect(terminos.map((t) => t.description)).toEqual(
        expect.arrayContaining([TERMINO_PREVIO, TERMINO_PROPIO, TERMINO_CANDIDATO]),
      );
    });

    /**
     * B-C5. El camino que B-C3 NO recorre: cuando el termino propio del candidato
     * choca con uno que el destino YA tiene, la limpieza lo BORRA en vez de
     * reasignarlo, y la vuelta atras tiene que RECREARLO con su id original.
     *
     * Existe porque ahi vivia un defecto latente del mismo tipo que el que tiro
     * B-C3: `repoSyn.insert({ id, ... })` no conserva el id sobre una columna
     * generada. Sin este caso, la recreacion seguiria sin cubrirse y el defecto
     * reaparecería el dia que un termino coincida — que es el caso mas probable,
     * no el raro.
     */
    it('B-C5: un sinonimo borrado por chocar con el destino se recrea con su id original', async () => {
      const { candidatoId, destinoId } = await sembrarPar();

      // Se fuerza el choque: el destino gana un termino identico al propio del
      // candidato, que es lo que hace saltar `uq_synonyms_tariff_desc`.
      await dataSource.query(
        `INSERT INTO synonyms (tariff_id, description, is_active) VALUES ($1, $2, true)`,
        [destinoId, TERMINO_PROPIO],
      );
      const [propio] = await dataSource.query<{ id: string }[]>(
        'SELECT id::text AS id FROM synonyms WHERE tariff_id = $1 AND description = $2',
        [candidatoId, TERMINO_PROPIO],
      );
      const idPropio = String(propio?.id);

      const cookie = await iniciarSesion(CORREO);
      const sinonimosAntes = await contar('SELECT count(*)::text AS n FROM synonyms');

      const aplicacion = await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        // El choque esta forzado: una fila de `synonyms` se borra, y eso es lo
        // que hay que confirmar para que el servidor deje pasar el lote.
        .send({
          items: [{ tariffId: candidatoId, targetTariffId: destinoId }],
          dryRun: false,
          confirmed: { synonymRowsToDelete: 1, tariffsToRemove: 1 },
        })
        .expect(200);
      const lote = aplicacion.body as {
        resource: { batchId: string; skippedDuplicateSynonyms: number };
      };

      // El termino propio se borro por duplicado, no se reasigno.
      expect(lote.resource.skippedDuplicateSynonyms).toBe(1);
      expect(
        await contar('SELECT count(*)::text AS n FROM synonyms WHERE id = $1', [idPropio]),
      ).toBe(0);

      const restauracion = await request(servidor)
        .post('/api/tariffs/synonym-candidates/rollback')
        .set('Cookie', cookie)
        .send({ batchId: lote.resource.batchId })
        .expect(200);

      // Recreado CON SU ID: una fila nueva con otro id seria "parecida", no la
      // misma, y cualquier referencia externa a ese id quedaria rota.
      expect(
        (restauracion.body as { resource: { recreatedSynonyms: number } }).resource,
      ).toMatchObject({ recreatedSynonyms: 1 });
      const [recreado] = await dataSource.query<{ tariff_id: string }[]>(
        'SELECT tariff_id::text AS tariff_id FROM synonyms WHERE id = $1',
        [idPropio],
      );
      expect(String(recreado?.tariff_id)).toBe(candidatoId);
      expect(await contar('SELECT count(*)::text AS n FROM synonyms')).toBe(sinonimosAntes);
    });

    /**
     * B-C9, feature #7. El corazon de la feature, y solo se puede probar contra
     * PostgreSQL de verdad: `apply` con `dryRun: false` EXIGE que quien llama
     * confirme los conteos que vio en el ensayo, y rechaza el lote **dentro de la
     * misma transaccion** si la realidad ya no coincide.
     *
     * El Nivel A fija la aritmetica con dobles; lo que no puede demostrar es que
     * el rechazo ocurra SIN `COMMIT` contra el motor. Aqui se afirma sobre la
     * base: tras el 409 el candidato sigue existiendo y el conteo de sinonimos no
     * se movio.
     *
     * ⚠️ El ensayo contra el CATALOGO REAL —158 candidatos, 68 destinos, 106
     * filas de sinonimo por borrar— es la ejecucion MANUAL del mismo par de
     * llamadas y esta declarada en
     * `progress/impl_el_informe_revela_los_sinonimos_que_se_borraran.md`.
     */
    it('B-C9: el servidor exige la confirmacion del ensayo contra la base real y rechaza la incorrecta sin COMMIT', async () => {
      const { candidatoId, destinoId } = await sembrarPar();

      // Se fuerza el choque, que es la unica situacion en la que hay filas de
      // sinonimo que borrar: el destino gana un termino identico al propio del
      // candidato.
      await dataSource.query(
        `INSERT INTO synonyms (tariff_id, description, is_active) VALUES ($1, $2, true)`,
        [destinoId, TERMINO_PROPIO],
      );

      const cookie = await iniciarSesion(CORREO);
      const items = [{ tariffId: candidatoId, targetTariffId: destinoId }];

      // 1) El ensayo es la UNICA fuente del numero: simula el lote completo en
      //    orden y revierte a proposito.
      const ensayo = await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        .send({ items, dryRun: true })
        .expect(200);
      const medido = (
        ensayo.body as { resource: { skippedDuplicateSynonyms: number; applied: number } }
      ).resource;

      const arancelesAntes = await contar('SELECT count(*)::text AS n FROM tariffs');
      const sinonimosAntes = await contar('SELECT count(*)::text AS n FROM synonyms');

      // 2) Con una confirmacion que NO coincide: 409 y la base intacta.
      await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        .send({
          items,
          dryRun: false,
          confirmed: { synonymRowsToDelete: 0, tariffsToRemove: medido.applied },
        })
        .expect(409);

      expect(await contar('SELECT count(*)::text AS n FROM tariffs')).toBe(arancelesAntes);
      expect(await contar('SELECT count(*)::text AS n FROM synonyms')).toBe(sinonimosAntes);

      // 3) Con la confirmacion que el ensayo devolvio: el lote se aplica.
      const aplicacion = await request(servidor)
        .post('/api/tariffs/synonym-candidates/apply')
        .set('Cookie', cookie)
        .send({
          items,
          dryRun: false,
          confirmed: {
            synonymRowsToDelete: medido.skippedDuplicateSynonyms,
            tariffsToRemove: medido.applied,
          },
        })
        .expect(200);
      const lote = aplicacion.body as { resource: { batchId: string } };

      expect(await contar('SELECT count(*)::text AS n FROM tariffs')).toBe(arancelesAntes - 1);

      // Se deshace para no dejar rastro a los casos que vienen despues.
      await request(servidor)
        .post('/api/tariffs/synonym-candidates/rollback')
        .set('Cookie', cookie)
        .send({ batchId: lote.resource.batchId })
        .expect(200);
    });
  });

  describe('busqueda contra la base real', () => {
    it('encuentra sin acentos y registra la busqueda en la bitacora', async () => {
      const cookie = await iniciarSesion(CORREO);
      const termino = `${PREFIJO}-crustaceos`;

      // Primero una busqueda que no encuentra nada: es lo que alimenta el
      // informe de sinonimos faltantes.
      await request(servidor)
        .get('/api/tariffs/search')
        .query({ q: termino, scope: 'description' })
        .set('Cookie', cookie)
        .expect(200);

      const filas = await dataSource.query<{ results: number }[]>(
        'SELECT results FROM searches WHERE term = $1',
        [termino],
      );
      expect(filas[0]?.results).toBe(0);
    });

    it('encuentra el arancel sembrado buscando sin acentos', async () => {
      const cookie = await iniciarSesion(CORREO);

      const respuesta = await request(servidor)
        .get('/api/tariffs/search')
        .query({ q: 'CRUSTACEOS', scope: 'description' })
        .set('Cookie', cookie)
        .expect(200);

      const cuerpo = respuesta.body as { resource: { total: number } };
      expect(cuerpo.resource.total).toBeGreaterThan(0);
    });
  });
});

/**
 * Aviso visible cuando la suite se omite. Sin esto, `pnpm run test:e2e` sin base
 * termina en verde con 0 pruebas y parece que el Nivel B se ejecuto.
 */
if (!hayBase) {
  describe('Nivel B omitido', () => {
    it('avisa que la suite necesita DB_HOST, DB_NAME y AUTH_SECRET para correr', () => {
      expect(hayBase).toBe(false);
    });
  });
}
