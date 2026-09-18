import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { admin } from 'better-auth/plugins';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';
import type { LoggerService } from '@nestjs/common';
import { UserRole } from '../users/enums/user-role.enum';
import { hayCorreoConfigurado } from '../mail/mail.config';
import type { EnviarRestablecimiento } from './password-reset';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * Costo de bcrypt. Es 10 porque con ese costo estan hechos los hashes que YA
 * existen en la tabla de usuarios.
 *
 * Subirlo no deja fuera a nadie: bcrypt lee el costo del propio hash al
 * comparar, asi que los hashes existentes siguen verificando con 10 y los nuevos
 * se crean con el valor de aqui. Es una decision de negocio y vive en un solo
 * lugar.
 */
export const BCRYPT_SALT_ROUNDS = 10;

/**
 * Duracion de la sesion. Son dos relojes y los aplica better-auth:
 *   - `expiresIn`: tope absoluto de la sesion.
 *   - `updateAge`: cada cuanto se renueva mientras se use.
 *
 * `updateAge` renueva por ventanas y no en cada peticion a proposito: lo segundo
 * seria un UPDATE contra la tabla de sesiones por cada request.
 */
const SESION_EXPIRA_EN = 60 * 60 * 24 * 7; // 7 dias
const SESION_SE_RENUEVA_CADA = 60 * 60 * 24; // 1 dia

/**
 * Normaliza el prefijo de un hash bcrypt.
 *
 * NO ES CODIGO MUERTO. En la tabla de usuarios hay hashes con prefijo `$2y$`,
 * mientras que la libreria `bcrypt` de Node emite y espera `$2a$`/`$2b$`. Los
 * tres prefijos son el MISMO algoritmo, pero `bcrypt.compare` rechaza el que no
 * reconoce **devolviendo false, no lanzando**. Sin esta normalizacion, esos 8
 * usuarios no pueden entrar y el sintoma es "contraseña incorrecta": parece que
 * olvidaron su clave.
 *
 * Se aplica en cada comparacion, y no una sola vez sobre la base, porque un hash
 * `2y` puede volver a entrar por cualquier otra via: una recarga de datos o una
 * restauracion parcial.
 */
export function normalizarPrefijoBcrypt(hash: string): string {
  return hash.startsWith('$2y$') ? `$2b$${hash.slice(4)}` : hash;
}

/** Lo que `opcionesDeAuth` necesita de la aplicacion y no de la configuracion. */
export interface DependenciasDeAuth {
  logger: LoggerService;
  /**
   * Callback de envio del enlace de restablecimiento. Opcional porque sin bloque
   * `MAIL_*` no hay a quien pedirselo; ver el interruptor mas abajo.
   */
  enviarRestablecimiento?: EnviarRestablecimiento;
}

/**
 * Adaptador del logger de better-auth. **Criterio 3, canales 4 y 5.**
 *
 * Por omision la libreria escribe a consola con `console.error(mensaje, ...args)`
 * — fuera de Winston, fuera de los archivos rotados, y en un contenedor eso ES
 * un log. Peor: `runInBackgroundOrAwait` la invoca con el OBJETO DE ERROR
 * COMPLETO como argumento extra, y los errores de nodemailer traen la direccion
 * del destinatario en `message`, en `rejected` y en `envelope`.
 *
 * Este adaptador traslada **solo el mensaje** y descarta los `...args`. Mismo
 * criterio que `WinstonLoggerService`, que nunca serializa un objeto arbitrario.
 *
 * Se prefiere a `logger: { disabled: true }`, que cerraria el canal de un tiro
 * pero apagaria tambien los avisos utiles — entre ellos "Reset password isn't
 * enabled", que es justo el apagado ruidoso que esta feature busca.
 */
function adaptadorDeLogger(logger: LoggerService): BetterAuthOptions['logger'] {
  return {
    level: 'warn',
    log: (nivel, mensaje) => {
      if (nivel === 'error') {
        logger.error(mensaje);
      } else if (nivel === 'warn') {
        logger.warn(mensaje);
      } else if (nivel === 'debug') {
        logger.debug?.(mensaje);
      } else {
        logger.log(mensaje);
      }
    },
  };
}

/**
 * Opciones de better-auth, **sin la base de datos**.
 *
 * Se extraen a una funcion pura por un motivo concreto y medido: construir la
 * instancia con `betterAuth(...)` abre un pool de PostgreSQL, asi que todo lo
 * que viviera dentro de `crearAuth` quedaba fuera del Nivel A
 * (`docs/verifications.md` §4). Con las opciones aparte, la configuracion se
 * verifica con pruebas unitarias: el candado de `requireEmailVerification`, la
 * vigencia del enlace, la revocacion de sesiones, el adaptador del logger y —lo
 * mas importante— que `password.verify` con bcrypt sigue en su sitio tras el
 * refactor.
 */
export function opcionesDeAuth(config: EnvironmentVariables, deps: DependenciasDeAuth) {
  return {
    secret: config.AUTH_SECRET,
    baseURL: config.AUTH_BASE_URL,
    // Coincide con la ruta donde main.ts monta el handler. Si los dos valores se
    // separan, better-auth genera URL que no existen y el cliente recibe 404 en
    // el callback, no en la peticion que lo origino.
    basePath: '/api/auth',
    trustedOrigins: config.CORS_ORIGINS,

    // Criterio 3, canales 4 y 5. Ver `adaptadorDeLogger`.
    logger: adaptadorDeLogger(deps.logger),

    emailAndPassword: {
      enabled: true,
      /**
       * Cerrado a proposito: este producto no tiene registro publico. Las
       * cuentas las crea un administrador, y el alta pasa por el plugin `admin`,
       * que exige rol de administrador.
       *
       * Si esto se abre algun dia, hay que decidir antes que rol recibe quien se
       * registra: `role` es `input: false`, asi que hoy nadie puede pedir 'admin'.
       */
      disableSignUp: true,
      /**
       * En false porque los 8 usuarios existentes no tienen correo verificable y
       * no hay servicio de correo configurado. Con esto en true y sin
       * `sendVerificationEmail`, nadie podria entrar y no habria forma de
       * arreglarlo desde la aplicacion.
       */
      requireEmailVerification: false,
      minPasswordLength: 8,

      /**
       * EL INTERRUPTOR del restablecimiento por correo.
       *
       * Se registra **solo si hay bloque `MAIL_*`**. Sin el, la opcion no se
       * pasa y better-auth responde `400 RESET_PASSWORD_DISABLED` ("Reset
       * password isn't enabled"): un apagado RUIDOSO.
       *
       * La alternativa —registrarlo siempre y que el envio falle— devolveria un
       * `200 "revisa tu correo"` con un token ya escrito en `auth_verification`
       * y ningun correo enviado: la feature pareceria funcionar. Entre fallar
       * fuerte y mentir suave, falla fuerte. En produccion esto no ocurre nunca:
       * `env.validation.ts` impide arrancar sin el bloque (regla 3).
       */
      sendResetPassword: hayCorreoConfigurado(config) ? deps.enviarRestablecimiento : undefined,

      /**
       * Criterio 1: vigencia LIMITADA y explicita, en segundos. Sin declararla
       * se hereda la hora por omision de la libreria.
       *
       * Riesgo residual declarado: el token se guarda **en claro** en
       * `auth_verification.identifier` (`reset-password:<token>`); lo arma la
       * libreria y no es configurable. Quien pueda leer esa tabla puede
       * fabricar un restablecimiento mientras el token viva — un argumento mas
       * para que la ventana sea corta.
       */
      resetPasswordTokenExpiresIn: config.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60,

      /**
       * Quien restablece su contraseña suele hacerlo porque teme que alguien
       * mas entro. Dejar viva la sesion de ese alguien vuelve inutil el
       * restablecimiento. Costo aceptado y conocido: al restablecer, la persona
       * sale tambien de sus otros dispositivos.
       */
      revokeSessionsOnPasswordReset: true,

      password: {
        hash: (password: string) => bcrypt.hash(password, BCRYPT_SALT_ROUNDS),
        /**
         * bcrypt y no el scrypt por omision de better-auth: los hashes que ya
         * estan en la base son bcrypt. Con el scrypt por omision, los 8 usuarios
         * existentes quedan fuera del sistema.
         *
         * ⚠️ Y desde esta feature hay un segundo motivo: el canje de
         * `/reset-password` llama a `ctx.context.password.hash`. Sin esta
         * funcion, la contraseña NUEVA se guardaria con scrypt y la persona no
         * podria entrar ni con la clave que acaba de fijar.
         */
        verify: ({ hash, password }: { hash: string; password: string }) =>
          bcrypt.compare(password, normalizarPrefijoBcrypt(hash)),
      },
    },

    session: {
      modelName: 'auth_session',
      expiresIn: SESION_EXPIRA_EN,
      updateAge: SESION_SE_RENUEVA_CADA,
    },

    user: {
      modelName: 'auth_user',
      additionalFields: {
        /**
         * La credencial es el correo, no el `username`: asi autentica
         * better-auth. `username` se conserva como dato de identidad y de
         * presentacion — es como los usuarios se reconocen entre ellos — pero no
         * sirve para iniciar sesion.
         *
         * `input: false`: no se acepta del cliente. Lo asigna quien crea al
         * usuario, y asi nadie puede reclamar el `username` de otro al darse de
         * alta.
         */
        username: { type: 'string', required: false, input: false },
      },
    },

    account: { modelName: 'auth_account' },
    verification: { modelName: 'auth_verification' },

    plugins: [
      /**
       * Plugin `admin`: da el alta, el listado, el veto y el cambio de rol de
       * usuarios, con la comprobacion de rol hecha por la propia libreria en sus
       * rutas. Es lo que permite tener `disableSignUp: true` sin quedarse sin
       * forma de crear usuarios.
       *
       * Declara las columnas `role`, `banned`, `banReason` y `banExpires` en
       * `auth_user`, y `impersonatedBy` en `auth_session`: estan en
       * sql/001-esquema.sql. Sin ellas, sus rutas fallan al escribir.
       */
      admin({
        // El plugin usa 'user' por omision; en este dominio el rol no privilegiado
        // se llama 'client', y el CHECK ck_auth_user_role de la base solo acepta
        // 'admin' o 'client'. Dejar el valor por omision produciria un 23514 al
        // crear un usuario.
        defaultRole: UserRole.Client,
        adminRoles: [UserRole.Admin],
      }),
    ],

    advanced: {
      /**
       * Las cookies de sesion viajan entre dos origenes distintos (el front en
       * :5173 y la API en :3000), asi que tienen que ser `SameSite=None` y, con
       * eso, `Secure`. En desarrollo sobre http eso no funciona: por eso el
       * modo depende del entorno.
       *
       * En produccion los dos deberian servirse bajo el mismo dominio; mientras
       * no sea asi, `crossSubDomainCookies` no basta y el navegador descarta la
       * cookie SIN error visible: el login "funciona" y la siguiente peticion
       * llega sin sesion.
       */
      useSecureCookies: config.NODE_ENV === 'production',
      defaultCookieAttributes: {
        sameSite: config.NODE_ENV === 'production' ? 'none' : 'lax',
        secure: config.NODE_ENV === 'production',
        httpOnly: true,
      },
    },
  } satisfies BetterAuthOptions;
}

/**
 * Instancia de better-auth. Es el dueño de la autenticacion: emision y
 * validacion de la sesion, hash de contraseñas y roles. No hay ninguna otra
 * pieza que emita credenciales.
 *
 * Se construye con una funcion y no como una constante de modulo porque necesita
 * la configuracion validada: una constante se evaluaria al importar el archivo,
 * antes de que `ConfigModule` exista, y leeria `process.env` en crudo.
 *
 * Lo unico que aporta sobre `opcionesDeAuth` es la base de datos — y es justo lo
 * que abre el pool, por eso lo demas vive aparte y se puede probar sin base.
 */
export function crearAuth(config: EnvironmentVariables, pool: Pool, deps: DependenciasDeAuth) {
  return betterAuth({ database: pool, ...opcionesDeAuth(config, deps) });
}

/**
 * Pool de PostgreSQL de better-auth.
 *
 * better-auth habla con la base por su cuenta y NO por TypeORM. No es una
 * duplicacion evitable: la libreria arma su SQL con Kysely y no tiene adaptador
 * de TypeORM. Consecuencia practica: son dos pools contra la misma base, y las
 * tablas `auth_*` NO participan de las transacciones de TypeORM. Una operacion
 * que tenga que ser atomica entre un usuario y un arancel no se puede escribir
 * como una sola transaccion.
 *
 * ⚠️ Se crea aparte de `crearAuth` para que alguien pueda CERRARLO. Cuando el
 * pool vivia dentro de la funcion, nadie tenia la referencia y nunca se cerraba:
 * la aplicacion no soltaba sus conexiones al recibir SIGTERM, y Jest terminaba la
 * suite e2e con "did not exit one second after the test run" — un handle abierto,
 * que es el mismo defecto visto desde las pruebas. `AuthModule` lo cierra en
 * `onModuleDestroy`. Medido en el Nivel B el 2026-09-10.
 */
export function crearPoolDeAuth(config: EnvironmentVariables): Pool {
  return new Pool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASS,
    database: config.DB_NAME,
  });
}

/** Tipo de la instancia, para tipar el provider y los consumidores. */
export type Auth = ReturnType<typeof crearAuth>;

/** Token de inyeccion de la instancia de better-auth. */
export const BETTER_AUTH = 'BETTER_AUTH';

/** Token de inyeccion del pool de better-auth. Lo necesita quien lo cierra. */
export const AUTH_POOL = 'AUTH_POOL';
