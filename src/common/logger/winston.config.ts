import * as os from 'node:os';
import * as winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';

// `process.env.NODE_ENV` se lee en crudo: el logger existe ANTES que
// ConfigModule (main.ts lo necesita para `bufferLogs`), asi que no pasa por
// `validateEnv`. Se compara contra estas constantes ancladas a `string` para no
// depender del esquema de zod desde un archivo que corre antes que el.
const DEVELOPMENT = 'development';
const TEST = 'test';

/**
 * Configuracion de winston: consola coloreada, rotacion diaria de un archivo de
 * errores y otro de aplicacion, nivel segun NODE_ENV.
 *
 * Equivale a `writable/logs/log-YYYY-MM-DD.log` de CodeIgniter, con dos
 * diferencias que importan: el archivo rota por tamaño ademas de por fecha (el
 * origen crecia sin limite) y los errores van a su propio archivo, para que un
 * 500 no se pierda entre miles de lineas de nivel debug.
 *
 * Seguridad de datos: nunca se registran contraseñas, AUTH_SECRET ni cadenas de
 * conexion. Los formatters solo serializan los metadatos que se les pasan, y
 * `WinstonLoggerService` controla cuales son.
 */
export function buildWinstonOptions(): winston.LoggerOptions {
  const env = process.env.NODE_ENV ?? DEVELOPMENT;
  const level = env === DEVELOPMENT ? 'debug' : 'info';

  const fileFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  );

  const transports: winston.transport[] = [
    new winston.transports.Console({
      // En pruebas solo los errores: una bateria de cientos de tests con el log
      // en debug esconde la salida de Jest, que es lo que se esta leyendo.
      level: env === TEST ? 'error' : level,
      format: winston.format.combine(winston.format.colorize(), winston.format.simple()),
    }),
    new DailyRotateFile({
      level: 'error',
      filename: './logs/error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '30d',
      format: fileFormat,
    }),
    new DailyRotateFile({
      filename: './logs/arancode-%DATE%.log',
      datePattern: 'YYYY-MM-DD-HH',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '14d',
      format: fileFormat,
    }),
  ];

  return {
    level,
    format: fileFormat,
    transports,
    exitOnError: false,
    defaultMeta: { service: 'arancode-api', hostname: os.hostname() },
  };
}
