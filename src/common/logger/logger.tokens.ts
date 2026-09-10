/**
 * Token de inyeccion del logger de la aplicacion.
 *
 * Se usa un token propio en vez de inyectar la clase `WinstonLoggerService`
 * directamente para que los consumidores (p. ej. `HttpExceptionFilter`) tipen su
 * dependencia como la interfaz `LoggerService` de `@nestjs/common`, y para que sus
 * specs la mockeen con un `Pick<LoggerService, ...>` sin acoplarse a Winston.
 */
export const APP_LOGGER = 'APP_LOGGER';
