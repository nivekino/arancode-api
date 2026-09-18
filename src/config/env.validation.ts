import { z } from 'zod';

/**
 * Esquema de variables de entorno. Se valida TODO al arrancar y en un solo
 * lugar: si cada modulo leyera `process.env` por su cuenta, un valor ausente se
 * descubriria en la primera peticion que lo usa, en produccion.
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

const envSchemaBase = z.object({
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
   * Nunca un comodin: con cookies de sesion, `origin: '*'` no es la opcion
   * permisiva — el navegador rechaza `credentials: 'include'` contra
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

  // --- Correo saliente y restablecimiento de contraseña -------------------
  //
  // Regla que gobierna este bloque: NINGUN secreto tiene valor por omision. Un
  // MAIL_PASSWORD con valor por omision es un despliegue de produccion que
  // arranca "bien" con una credencial del repositorio.
  //
  // El bloque entero es OPCIONAL fuera de produccion: en desarrollo, en las
  // pruebas y en CI no hay relevo SMTP, y la aplicacion tiene que arrancar
  // igual. Lo que hace `hayCorreoConfigurado` con eso —no registrar
  // `sendResetPassword` y dejar que better-auth responda 400 "Reset password
  // isn't enabled"— es un apagado RUIDOSO, que es lo correcto.

  /** Relevo SMTP. Su presencia es lo que ENCIENDE el restablecimiento. */
  MAIL_HOST: z.string().min(1).optional(),
  MAIL_PORT: puerto.optional(),
  /**
   * `true` = TLS desde el primer byte (puerto 465). `false` = se negocia con
   * STARTTLS (587). No es un secreto, por eso admite valor por omision.
   *
   * `z.stringbool()` y no `z.coerce.boolean()`: lo segundo convierte la cadena
   * `"false"` en `true` —toda cadena no vacia es truthy— y el trafico saldria
   * cifrado o en claro al reves de lo configurado, sin ningun error.
   */
  MAIL_SECURE: z.stringbool().default(false),
  /** Opcional de verdad: un relevo interno puede no pedir autenticacion. */
  MAIL_USER: z.string().min(1).optional(),
  /** Sin valor por omision, jamas. Obligatoria si hay MAIL_USER (regla 2). */
  MAIL_PASSWORD: z.string().min(1).optional(),
  /**
   * Remitente. Admite la forma `arancode <no-reply@dominio>`, que NO es una
   * direccion de correo valida para `z.email()`: de ahi que sea `min(3)` y no
   * una validacion de correo.
   */
  MAIL_FROM: z.string().min(3).optional(),

  /**
   * Ruta del FRONT donde vive la pantalla de restablecimiento. El destino del
   * enlace lo decide el servidor, no el `redirectTo` que puede mandar el
   * cliente en una peticion publica y sin sesion.
   */
  PASSWORD_RESET_URL: urlHttp.optional(),
  /**
   * Vigencia del enlace, en minutos. 30 en vez de la hora por omision de
   * better-auth: el token se guarda EN CLARO en `auth_verification.identifier`
   * (lo arma la libreria y no es configurable), asi que la ventana corta es
   * parte de la defensa. No es un secreto: puede tener valor por omision.
   */
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
});

/** Origen (`esquema://host:puerto`) de una URL ya validada. */
function origenDe(url: string): string {
  return new URL(url).origin;
}

/**
 * Las cuatro reglas CRUZADAS del bloque de correo. Viven aqui y no en cada
 * campo porque ninguna se puede decidir mirando una sola variable.
 */
export const envSchema = envSchemaBase.superRefine((valores, ctx) => {
  const exigir = (campo: keyof z.infer<typeof envSchemaBase>, message: string): void => {
    if (valores[campo] === undefined) {
      ctx.addIssue({ code: 'custom', path: [campo], message });
    }
  };

  // Regla 1: bloque completo o bloque ausente. Media configuracion es la peor
  // de las tres: la aplicacion ARRANCA y falla al enviar, cuando la persona ya
  // pidio su enlace y no le llega nada.
  if (valores.MAIL_HOST !== undefined) {
    exigir('MAIL_PORT', 'es obligatoria cuando hay MAIL_HOST');
    exigir('MAIL_FROM', 'es obligatoria cuando hay MAIL_HOST');
    exigir('PASSWORD_RESET_URL', 'es obligatoria cuando hay MAIL_HOST');
  }

  // Regla 2: con usuario y sin contraseña, el relevo rechaza la autenticacion y
  // el sintoma aparece en el primer envio, no al arrancar.
  if (valores.MAIL_USER !== undefined) {
    exigir('MAIL_PASSWORD', 'es obligatoria cuando hay MAIL_USER');
  }

  // Regla 3: en produccion el bloque es obligatorio. Un despliegue sin correo es
  // un producto sin forma de recuperar una contraseña, y se descubre el dia que
  // alguien la olvida.
  if (valores.NODE_ENV === 'production') {
    exigir('MAIL_HOST', 'es obligatoria en production: sin correo no hay restablecimiento');
  }

  // Regla 4: el origen del enlace tiene que ser uno de los origenes de
  // confianza. Es el candado contra el error mas probable de todos: mandar a
  // ocho personas un enlace hacia un host equivocado.
  if (valores.PASSWORD_RESET_URL !== undefined) {
    const permitidos = valores.CORS_ORIGINS.map(origenDe);
    if (!permitidos.includes(origenDe(valores.PASSWORD_RESET_URL))) {
      ctx.addIssue({
        code: 'custom',
        path: ['PASSWORD_RESET_URL'],
        message: 'su origen no esta en CORS_ORIGINS',
      });
    }
  }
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
