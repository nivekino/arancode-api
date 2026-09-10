import { z } from 'zod';

/**
 * Esquema de variables de entorno. Reemplaza al `app/Config/*.php` del origen
 * CodeIgniter, donde cada clase de configuracion leia `env()` por su cuenta y un
 * valor ausente se descubria en la primera peticion que lo usaba.
 *
 * Se valida con **zod**, no con class-validator. La diferencia no es de gusto:
 * class-validator sobre una clase depende de `emitDecoratorMetadata` para saber a
 * que tipo convertir cada cadena que entrega el entorno, y ese metadato se pierde
 * si alguien quita la anotacion de tipo — cosa que `--fix` del linter hace solo
 * cuando la propiedad tiene valor por omision y no es `readonly`. Con zod la
 * conversion es explicita (`z.coerce.number()`) y no hay metadato que perder.
 */
export const NODE_ENVS = ['development', 'production', 'test'] as const;
export type NodeEnvironment = (typeof NODE_ENVS)[number];

const puerto = z.coerce.number().int().min(0).max(65535);

/**
 * URL http o https, con host.
 *
 * `z.url()` a secas NO basta, y la diferencia importa: acepta `localhost:5173`
 * (lo interpreta como esquema "localhost:" con ruta opaca "5173") y tambien
 * `ftp://x.com`. Es decir, aceptaria exactamente el error de configuracion mas
 * probable — escribir el origen del front sin `http://` — y el sintoma no seria
 * un fallo al arrancar sino un CORS que rechaza al front sin explicar por que.
 * Medido con zod 4.6.1 al escribir la prueba de este archivo.
 */
const urlHttp = z.url({ protocol: /^https?$/, hostname: /.+/ });

export const envSchema = z.object({
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  PORT: puerto.default(3000),

  DB_HOST: z.string().min(1),
  DB_PORT: puerto,
  DB_USER: z.string().min(1),
  DB_PASS: z.string().min(1),
  DB_NAME: z.string().min(1),

  /**
   * Secreto con el que better-auth firma la cookie de sesion y los tokens de
   * verificacion. El minimo de 32 caracteres no es decorativo: es lo que separa
   * un secreto de una contraseña que alguien escribio de memoria.
   */
  AUTH_SECRET: z.string().min(32),

  /**
   * URL publica de la API. better-auth la usa para construir las URL de sus
   * respuestas y para validar el origen de las peticiones. Si no coincide con la
   * URL por la que el front realmente llega, el login devuelve 403 sin decir por
   * que.
   */
  AUTH_BASE_URL: urlHttp,

  /**
   * Origenes del front autorizados, separados por coma. Se transforma a arreglo
   * aqui para que ni `main.ts` ni la configuracion de better-auth tengan que
   * volver a partir la cadena y quedar en desacuerdo.
   *
   * Sustituye al `origin: '*'` heredado: con cookies de sesion, un comodin no es
   * una opcion — el navegador rechaza `credentials: 'include'` contra
   * `Access-Control-Allow-Origin: *`, asi que un comodin aqui no seria permisivo,
   * seria un login que no funciona.
   */
  CORS_ORIGINS: z
    .string()
    .min(1)
    .transform((v) =>
      v
        .split(',')
        .map((o) => o.trim())
        .filter((o) => o !== ''),
    )
    .pipe(z.array(urlHttp).min(1)),
});

export type EnvironmentVariables = z.infer<typeof envSchema>;

/**
 * Valida el entorno al arrancar. La entrega a `ConfigModule.forRoot({ validate })`.
 *
 * Falla rapido y con detalle, pero **sin los valores**: el mensaje nombra la
 * variable y la restriccion que no cumplio, nunca su contenido. Un mensaje que
 * incluyera el valor pondria AUTH_SECRET o DB_PASS en la consola de arranque y,
 * de ahi, en el log del contenedor.
 */
export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const resultado = envSchema.safeParse(config);

  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
      .join('; ');
    throw new Error(`Validacion de variables de entorno fallida -> ${detalle}`);
  }

  return resultado.data;
}
