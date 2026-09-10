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
 *   B3  El hash bcrypt heredado del volcado (`$2y$`) contra el login real. Es la
 *       prueba que dice si los 8 usuarios migrados pueden entrar.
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
   * Crea el usuario de prueba escribiendo el hash bcrypt DIRECTAMENTE, con el
   * prefijo `$2y$` de PHP.
   *
   * Es la parte que hace que esta suite pruebe la migracion y no solo la
   * libreria: si se creara el usuario por el handler de better-auth, el hash
   * seria el que la libreria genera y el caso B3 no probaria nada.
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
    // base con los 11,306 aranceles migrados seria irreversible.
    await dataSource.query('DELETE FROM searches WHERE term LIKE $1', [`${PREFIJO}%`]);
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

  describe('B3 - hash bcrypt heredado del volcado', () => {
    /**
     * El caso que decide si la migracion sirve: el usuario tiene un hash con
     * prefijo `$2y$` escrito directo en la base, como los 8 del volcado. Si
     * `emailAndPassword.password.verify` de auth.config.ts se quitara, este login
     * fallaria con "contraseña incorrecta" — no con un error.
     */
    it('un usuario con hash $2y$ de PHP puede iniciar sesion', async () => {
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
     * Es la brecha del origen: el filtro `jwt` solo comprobaba que la sesion
     * existiera, y cualquier usuario autenticado podia dar de alta aranceles o
     * subir un Excel que reescribe la tabla.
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
