import * as bcrypt from 'bcrypt';
import type { LoggerService } from '@nestjs/common';
import type { BetterAuthOptions } from 'better-auth';
import type { EnvironmentVariables } from '../config/env.validation';
import { BCRYPT_SALT_ROUNDS, normalizarPrefijoBcrypt, opcionesDeAuth } from './auth.config';

const CLAVE = 'clave-de-prueba-del-spec';

/**
 * Hash con el prefijo `$2y$`, como los que hay en la tabla de usuarios.
 *
 * Se GENERA en cada corrida en vez de pegar uno real de la base, por dos razones:
 *
 *  1. **Seguridad de datos.** Un hash de la base es la credencial real de una
 *     persona. Pegarlo aqui lo pondria en el repositorio, en el historial de git
 *     y en cualquier copia del proyecto — para probar una funcion que solo
 *     manipula cuatro caracteres del prefijo.
 *  2. La prueba se vuelve autocontenida: no depende de conocer la contraseña en
 *     claro de ningun usuario.
 *
 * La simulacion es exacta: `$2y$` y `$2b$` son el MISMO algoritmo con el mismo
 * costo, y solo se distinguen por esa etiqueta (de ahi que reetiquetar funcione).
 * Asi que un hash de bcrypt de Node con el prefijo reescrito a `$2y$` es, byte a
 * byte, identico a uno con prefijo `2y` generado con esa sal.
 */
async function hashConPrefijo2y(clave: string): Promise<string> {
  const hash = await bcrypt.hash(clave, BCRYPT_SALT_ROUNDS);
  return `$2y$${hash.slice(4)}`;
}

describe('normalizarPrefijoBcrypt', () => {
  /**
   * Es la pieza que decide si los 8 usuarios con hash `2y` pueden entrar. `2y` y
   * `2b` son el MISMO algoritmo con el mismo costo y solo se distinguen por la
   * etiqueta, pero `bcrypt.compare` de Node rechaza el prefijo que no reconoce
   * **devolviendo false, no lanzando**. Sin esta funcion el sintoma es
   * "contraseña incorrecta": parece que esos usuarios olvidaron su clave.
   */
  it('reetiqueta el prefijo 2y como 2b', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    expect(normalizarPrefijoBcrypt(hash2y).startsWith('$2b$')).toBe(true);
  });

  it('deja intacto un hash que ya viene con prefijo 2b', () => {
    const hash2b = '$2b$10$abcdefghijklmnopqrstuv';
    expect(normalizarPrefijoBcrypt(hash2b)).toBe(hash2b);
  });

  it('deja intacto un hash con prefijo 2a', () => {
    const hash2a = '$2a$10$abcdefghijklmnopqrstuv';
    expect(normalizarPrefijoBcrypt(hash2a)).toBe(hash2a);
  });

  it('conserva el costo y la sal: solo cambia los cuatro primeros caracteres', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    expect(normalizarPrefijoBcrypt(hash2y).slice(4)).toBe(hash2y.slice(4));
  });

  /**
   * La prueba que de verdad importa: que un hash con prefijo `2y`, ya
   * normalizado, VERIFIQUE la contraseña original con la libreria de Node. Sin
   * esta, las de arriba solo confirmarian que una cadena se transformo.
   */
  it('permite que bcrypt de Node verifique la contraseña original de un hash 2y', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare(CLAVE, normalizarPrefijoBcrypt(hash2y))).resolves.toBe(true);
  });

  it('sigue rechazando la contraseña equivocada tras normalizar el prefijo', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare('otra-clave', normalizarPrefijoBcrypt(hash2y))).resolves.toBe(
      false,
    );
  });

  /**
   * Demuestra POR QUE la normalizacion hace falta, y es la prueba negativa del
   * conjunto: sin ella la comparacion falla **con la contraseña correcta**, y
   * devolviendo false — no lanzando. Es lo que haria pensar que esos usuarios
   * olvidaron su clave.
   */
  it('sin normalizar, bcrypt de Node NO reconoce el prefijo 2y y devuelve false', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare(CLAVE, hash2y)).resolves.toBe(false);
  });
});

describe('BCRYPT_SALT_ROUNDS', () => {
  /**
   * El costo es una decision de negocio y vive en un solo lugar. 10 es el costo
   * con el que estan hechos los hashes que ya existen en la base.
   */
  it('es 10, el mismo costo de los hashes que ya existen en la base', () => {
    expect(BCRYPT_SALT_ROUNDS).toBe(10);
  });

  it('produce hashes que la propia libreria verifica', async () => {
    const hash = await bcrypt.hash('clave-de-prueba', BCRYPT_SALT_ROUNDS);
    await expect(bcrypt.compare('clave-de-prueba', hash)).resolves.toBe(true);
  });

  /**
   * bcrypt lee el costo del PROPIO hash al comparar. Es lo que permite subir el
   * costo en el futuro sin invalidar los hashes ya existentes, y por eso el
   * numero se puede cambiar sin reprocesar nada.
   */
  it('escribe el costo dentro del hash, que es lo que permite subirlo sin romper los viejos', async () => {
    const hash = await bcrypt.hash('x', BCRYPT_SALT_ROUNDS);
    expect(hash).toContain(`$${String(BCRYPT_SALT_ROUNDS)}$`);
  });
});

// ===========================================================================
// Bateria T19-T25 del diseno (progress/design_restablecimiento_de_contrasena.md
// seccion 5): la configuracion nueva de better-auth para el restablecimiento
// de contrasena.
//
// Estas pruebas llaman a `opcionesDeAuth(...)`, NUNCA a `crearAuth`: construir
// la instancia de better-auth abre un pool de PostgreSQL
// (docs/verifications.md seccion 4). Esa extraccion es justo lo que permite
// verificar en Nivel A la configuracion que antes solo se podia declarar.
//
// Datos: TODO inventado, dominio `example.test`.
// ===========================================================================

const DESTINATARIO_DE_PRUEBA = 'persona@example.test';

/**
 * Fixtures con `satisfies`, no con anotacion de tipo: con la anotacion,
 * `no-misused-spread` marca el `...` y el hook `PostToolUse` (eslint --fix en
 * cada guardado) deja el archivo tocado. Acoplamiento #14.
 */
const CONFIG_SIN_CORREO = {
  NODE_ENV: 'test',
  PORT: 3000,
  DB_HOST: 'localhost',
  DB_PORT: 5432,
  DB_USER: 'postgres',
  DB_PASS: 'solo-local',
  DB_NAME: 'arancode',
  AUTH_SECRET: 'x'.repeat(32),
  AUTH_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: ['http://localhost:5173'],
  // MAIL_SECURE tiene valor por omision en el esquema, asi que despues de
  // validar SIEMPRE trae un booleano: no es opcional en el tipo de salida.
  MAIL_SECURE: false,
  PASSWORD_RESET_TOKEN_TTL_MINUTES: 30,
} satisfies EnvironmentVariables;

const CONFIG_CON_CORREO = {
  ...CONFIG_SIN_CORREO,
  MAIL_HOST: 'smtp.example.test',
  MAIL_PORT: 587,
  MAIL_SECURE: false,
  MAIL_FROM: 'arancode <no-reply@example.test>',
  PASSWORD_RESET_URL: 'http://localhost:5173/restablecer-contrasena',
} satisfies EnvironmentVariables;

/** Doble del callback de envio. No manda nada: aqui solo importa si se registra. */
const enviarRestablecimiento = jest.fn((): Promise<void> => Promise.resolve());

function crearDeps() {
  const registrado: string[] = [];
  const anotar = (mensaje: unknown, ...extra: unknown[]): void => {
    registrado.push(
      [mensaje, ...extra].map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' '),
    );
  };
  const logger: LoggerService = {
    log: jest.fn(anotar),
    warn: jest.fn(anotar),
    error: jest.fn(anotar),
  };
  return { deps: { logger, enviarRestablecimiento }, registrado };
}

/**
 * Extrae el verificador de contrasenas declarado en las opciones. Lanza si no
 * existe: sin el, los 8 usuarios con hash `2y` dejan de poder entrar y el
 * sintoma seria "contraseña incorrecta", no un error.
 */
function verificadorDe(opciones: BetterAuthOptions) {
  const verify = opciones.emailAndPassword?.password?.verify;
  if (!verify) {
    throw new Error('opcionesDeAuth no declaro emailAndPassword.password.verify');
  }
  return verify;
}

describe('opcionesDeAuth - restablecimiento de contrasena', () => {
  /**
   * El interruptor de la feature. Con correo configurado, better-auth recibe el
   * callback y el flujo funciona.
   */
  it('registra sendResetPassword solo cuando hay correo configurado', () => {
    const { deps } = crearDeps();

    const opciones = opcionesDeAuth(CONFIG_CON_CORREO, deps);

    expect(typeof opciones.emailAndPassword.sendResetPassword).toBe('function');
  });

  /**
   * Y sin el bloque `MAIL_*` la opcion NO se pasa, aunque la dependencia exista:
   * better-auth responde 400 "Reset password isn't enabled". Apagado RUIDOSO.
   * La alternativa —registrar siempre el callback y que el envio falle— da un
   * 200 "revisa tu correo" con un token creado en la base y ningun correo
   * enviado: la feature parece funcionar y no funciona.
   */
  it('sin correo configurado no registra sendResetPassword, para que el flujo quede apagado y no falle en silencio', () => {
    const { deps } = crearDeps();

    const opciones = opcionesDeAuth(CONFIG_SIN_CORREO, deps);

    expect(opciones.emailAndPassword.sendResetPassword).toBeUndefined();
  });

  /**
   * Criterio 1: vigencia limitada, y EXPLICITA. Sin declararla se hereda la hora
   * por omision de la libreria. La configuracion esta en minutos porque es como
   * se habla del plazo; better-auth la quiere en segundos.
   */
  it('la vigencia del enlace sale de la configuracion y se declara en segundos', () => {
    const { deps } = crearDeps();

    const opciones = opcionesDeAuth(
      { ...CONFIG_CON_CORREO, PASSWORD_RESET_TOKEN_TTL_MINUTES: 45 },
      deps,
    );

    expect(opciones.emailAndPassword.resetPasswordTokenExpiresIn).toBe(45 * 60);
  });

  /**
   * CANDADO. `auth_user."emailVerified"` es `boolean NOT NULL DEFAULT false` y
   * no hay evidencia de que ninguno de los 8 usuarios existentes este en `true`.
   * Con `requireEmailVerification: true`, el `sign-in` responde 403 a todos
   * ellos y dispara `sendVerificationEmail`, que esta feature NO configura:
   * nadie entraria y no habria forma de arreglarlo desde la aplicacion.
   *
   * Esta feature agrega servicio de correo, asi que la tentacion es obvia.
   * Verificar el correo es OTRA feature (D6 + D3), con su propia decision sobre
   * las cuentas ya existentes.
   */
  it('mantiene requireEmailVerification en false: esta feature no la cambia', () => {
    const { deps } = crearDeps();

    const opciones = opcionesDeAuth(CONFIG_CON_CORREO, deps);

    expect(opciones.emailAndPassword.requireEmailVerification).toBe(false);
  });

  /**
   * Criterio 2, la mitad que si es nuestra. Quien restablece su contraseña suele
   * hacerlo porque teme que alguien mas entro: dejar viva la sesion del atacante
   * vuelve inutil el restablecimiento. Costo aceptado: la persona sale de sus
   * otros dispositivos.
   */
  it('revoca las sesiones abiertas al restablecer la contraseña', () => {
    const { deps } = crearDeps();

    const opciones = opcionesDeAuth(CONFIG_CON_CORREO, deps);

    expect(opciones.emailAndPassword.revokeSessionsOnPasswordReset).toBe(true);
  });

  /**
   * El refactor mueve `password.hash` y `password.verify` de sitio. Si se
   * perdieran, better-auth volveria a su scrypt por omision: los 8 usuarios
   * existentes dejarian de entrar Y el canje de esta misma feature guardaria la
   * contraseña nueva con scrypt, de modo que la persona no podria entrar ni con
   * la clave que acaba de fijar. Acoplamiento #3.
   */
  it('sigue verificando con bcrypt un hash con prefijo 2y despues de extraer las opciones', async () => {
    const { deps } = crearDeps();
    const hash2y = await hashConPrefijo2y(CLAVE);

    const verify = verificadorDe(opcionesDeAuth(CONFIG_CON_CORREO, deps));

    await expect(verify({ hash: hash2y, password: CLAVE })).resolves.toBe(true);
  });

  /**
   * Criterio 3, canales 4 y 5. El logger por omision de better-auth escribe a
   * consola —fuera de Winston y fuera de los archivos rotados— con
   * `console.error(mensaje, ...args)`. Y `runInBackgroundOrAwait` lo invoca con
   * el OBJETO DE ERROR COMPLETO como argumento extra.
   *
   * El adaptador traslada SOLO el mensaje y descarta los `...args`: mismo
   * criterio que `WinstonLoggerService`, que nunca serializa un objeto
   * arbitrario. Se prefiere esto a `logger: { disabled: true }`, que ademas
   * apagaria el aviso "Reset password isn't enabled" — el apagado ruidoso.
   */
  it('el logger que recibe better-auth no traslada al log los argumentos extra', () => {
    const { deps, registrado } = crearDeps();
    const errorConCorreo = Object.assign(new Error(`550 <${DESTINATARIO_DE_PRUEBA}> rejected`), {
      rejected: [DESTINATARIO_DE_PRUEBA],
    });

    const opciones = opcionesDeAuth(CONFIG_CON_CORREO, deps);
    opciones.logger?.log?.('error', 'Failed to run background task:', errorConCorreo);

    expect(registrado).toEqual(['Failed to run background task:']);
  });
});
