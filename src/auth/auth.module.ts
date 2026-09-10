import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BETTER_AUTH, crearAuth, type Auth } from './auth.config';
import { SessionGuard } from './guards/session.guard';
import { RolesGuard } from './guards/roles.guard';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * Modulo de autenticacion. Provee la instancia de better-auth y los dos guards.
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
  providers: [
    {
      provide: BETTER_AUTH,
      inject: [ConfigService],
      // `ConfigService<EnvironmentVariables, true>` + `{ infer: true }`: un typo
      // en el nombre de una variable es error de compilacion, no un `undefined`
      // en runtime, y cada `get` llega tipado segun el esquema de zod.
      useFactory: (config: ConfigService<EnvironmentVariables, true>): Auth =>
        crearAuth({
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
        }),
    },
    SessionGuard,
    RolesGuard,
  ],
  exports: [BETTER_AUTH, SessionGuard, RolesGuard],
})
export class AuthModule {}
