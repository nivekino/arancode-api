import { Global, Module } from '@nestjs/common';
import * as winston from 'winston';
import { buildWinstonOptions } from './winston.config';
import { WinstonLoggerService } from './winston-logger.service';
import { APP_LOGGER } from './logger.tokens';

/**
 * Modulo global que provee el logger de la aplicacion.
 *
 * Dos formas de registro, por dos razones distintas:
 * - `useExisting` (no `useClass`) para que el token `APP_LOGGER` y la clase
 *   `WinstonLoggerService` apunten a la MISMA instancia. Una segunda instancia
 *   abriria un segundo juego de transports y duplicaria cada linea en los
 *   archivos rotados.
 * - Se exporta tambien la clase para que `main.ts` la resuelva tipada
 *   (`app.get(WinstonLoggerService)`); resolver por el token string devuelve
 *   `any` y dispararia `@typescript-eslint/no-unsafe-argument` en
 *   `app.useLogger(...)`.
 */
@Global()
@Module({
  providers: [
    {
      provide: WinstonLoggerService,
      useFactory: () => new WinstonLoggerService(winston.createLogger(buildWinstonOptions())),
    },
    { provide: APP_LOGGER, useExisting: WinstonLoggerService },
  ],
  exports: [WinstonLoggerService, APP_LOGGER],
})
export class LoggerModule {}
