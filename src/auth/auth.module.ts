import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import {
  AUTH_POOL,
  BETTER_AUTH,
  crearAuth,
  crearPoolDeAuth,
  type Auth,
  type DependenciasDeAuth,
} from './auth.config';
import { crearSendResetPassword } from './password-reset';
import { SessionGuard } from './guards/session.guard';
import { RolesGuard } from './guards/roles.guard';
import { APP_LOGGER } from '../common/logger/logger.tokens';
import { MailModule } from '../mail/mail.module';
import { MailService } from '../mail/mail.service';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * Lee del ConfigService el subconjunto que necesitan better-auth y su pool.
 *
 * `ConfigService<EnvironmentVariables, true>` + `{ infer: true }`: un typo en el
 * nombre de una variable es error de compilacion, no un `undefined` en runtime,
 * y cada `get` llega tipado segun el esquema de zod.
 *
 * Esta en una funcion porque la usan DOS providers (el pool y la instancia), y
 * duplicar las diez lineas invita a que se separen.
 */
function leerConfig(config: ConfigService<EnvironmentVariables, true>): EnvironmentVariables {
  return {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    PORT: config.get('PORT', { infer: true }),
    DB_HOST: config.get('DB_HOST', { infer: true }),
    DB_PORT: config.get('DB_PORT', { infer: true }),
    DB_USER: config.get('DB_USER', { infer: true }),
    DB_PASS: config.get('DB_PASS', { infer: true }),
    DB_NAME: config.get('DB_NAME', { infer: true }),
    AUTH_SECRET: config.get('AUTH_SECRET', { infer: true }),
    AUTH_BASE_URL: config.get('AUTH_BASE_URL', { infer: true }),
    CORS_ORIGINS: config.get('CORS_ORIGINS', { infer: true }),
    MAIL_HOST: config.get('MAIL_HOST', { infer: true }),
    MAIL_PORT: config.get('MAIL_PORT', { infer: true }),
    MAIL_SECURE: config.get('MAIL_SECURE', { infer: true }),
    MAIL_USER: config.get('MAIL_USER', { infer: true }),
    MAIL_PASSWORD: config.get('MAIL_PASSWORD', { infer: true }),
    MAIL_FROM: config.get('MAIL_FROM', { infer: true }),
    PASSWORD_RESET_URL: config.get('PASSWORD_RESET_URL', { infer: true }),
    PASSWORD_RESET_TOKEN_TTL_MINUTES: config.get('PASSWORD_RESET_TOKEN_TTL_MINUTES', {
      infer: true,
    }),
  };
}

/**
 * Arma las dependencias de `crearAuth`.
 *
 * El callback de restablecimiento se construye **solo si hay
 * `PASSWORD_RESET_URL`**, que `env.validation.ts` exige en cuanto hay
 * `MAIL_HOST` (regla 1). Si falta, `opcionesDeAuth` no registra
 * `sendResetPassword` y el flujo queda apagado de forma ruidosa.
 */
function armarDependencias(
  valores: EnvironmentVariables,
  logger: LoggerService,
  correo: MailService,
): DependenciasDeAuth {
  const urlDelFront = valores.PASSWORD_RESET_URL;

  return {
    logger,
    enviarRestablecimiento:
      urlDelFront === undefined
        ? undefined
        : crearSendResetPassword({
            correo,
            logger,
            urlDelFront,
            minutos: valores.PASSWORD_RESET_TOKEN_TTL_MINUTES,
          }),
  };
}

/**
 * Modulo de autenticacion. Provee la instancia de better-auth, su pool y los dos
 * guards.
 *
 * Es `@Global()` a proposito: `SessionGuard` se declara con `@UseGuards(...)`
 * sobre cada controlador que lo usa, y NestJS instancia un guard asi por DI en el
 * modulo donde vive el CONTROLADOR — no donde vive el guard. Sin ser global,
 * cada modulo con endpoints protegidos tendria que importar AuthModule, y
 * olvidarlo produce un fallo al arrancar (`Nest can't resolve dependencies of
 * SessionGuard`) que ningun test unitario ve, porque los specs sobreescriben el
 * guard.
 *
 * Los modulos de dominio lo importan igualmente, de forma explicita: el
 * `@Global()` es la red de seguridad, el import es la documentacion.
 *
 * NO expone un controlador. Las rutas de autenticacion (`/api/auth/*`) las sirve
 * el handler de better-auth, montado como middleware de Express en `main.ts`.
 * Declarar aqui un controlador bajo `/auth` seria una ruta que el middleware
 * intercepta antes: quedaria muerta sin que nada lo indicara.
 */
@Global()
@Module({
  // MailModule NO es global: se importa aqui, que es el unico modulo que lo
  // consume. El import es la documentacion de quien depende de quien.
  imports: [MailModule],
  providers: [
    {
      provide: AUTH_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): Pool =>
        crearPoolDeAuth(leerConfig(config)),
    },
    {
      provide: BETTER_AUTH,
      inject: [ConfigService, AUTH_POOL, APP_LOGGER, MailService],
      useFactory: (
        config: ConfigService<EnvironmentVariables, true>,
        pool: Pool,
        logger: LoggerService,
        correo: MailService,
      ): Auth => {
        const valores = leerConfig(config);
        return crearAuth(valores, pool, armarDependencias(valores, logger, correo));
      },
    },
    SessionGuard,
    RolesGuard,
  ],
  exports: [BETTER_AUTH, AUTH_POOL, SessionGuard, RolesGuard],
})
export class AuthModule implements OnModuleDestroy {
  constructor(@Inject(AUTH_POOL) private readonly pool: Pool) {}

  /**
   * Cierra el pool de better-auth al apagar la aplicacion.
   *
   * TypeORM cierra el suyo por su cuenta (`TypeOrmModule` lo hace en su propio
   * ciclo de vida); este es el segundo pool, y nadie mas lo iba a cerrar. Sin
   * esto, la aplicacion deja conexiones colgadas al recibir SIGTERM — que en un
   * contenedor que se reinicia varias veces puede agotar `max_connections` de
   * PostgreSQL — y la suite e2e no puede terminar.
   *
   * Para que corra con una senal del sistema y no solo con `app.close()`,
   * `main.ts` llama a `app.enableShutdownHooks()`.
   */
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
