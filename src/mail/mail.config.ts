import type { SMTPTransportOptions } from 'nodemailer';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * Lo que el transporte necesita de la configuracion, y nada mas. Se declara
 * como `Pick` para que estas dos funciones se puedan llamar con el objeto de
 * configuracion completo (como hace `auth.config.ts`) o con el subconjunto que
 * lee `MailModule`, sin ningun `as`.
 */
export type ConfiguracionDeCorreo = Pick<
  EnvironmentVariables,
  'MAIL_HOST' | 'MAIL_PORT' | 'MAIL_SECURE' | 'MAIL_USER' | 'MAIL_PASSWORD'
>;

/**
 * ¿Hay servicio de correo configurado?
 *
 * `MAIL_HOST` es el interruptor de toda la feature: `env.validation.ts` exige
 * el resto del bloque en cuanto esta presente (regla 1), asi que con el basta.
 *
 * De esto depende que `auth.config.ts` registre o no `sendResetPassword`. Sin
 * el, better-auth responde `400 RESET_PASSWORD_DISABLED` — un apagado RUIDOSO.
 * La alternativa —registrar siempre el callback y que el envio falle— daria un
 * `200 "revisa tu correo"` con un token ya creado en la base y ningun correo
 * enviado: la feature PARECE funcionar y no funciona.
 */
export function hayCorreoConfigurado(config: EnvironmentVariables): boolean {
  return config.MAIL_HOST !== undefined;
}

/**
 * Opciones del transporte SMTP, a partir de la configuracion YA validada. Nunca
 * `process.env` en crudo: mismo criterio que `crearAuth(config, pool)`.
 *
 * Tres decisiones, las tres con consecuencia:
 *
 *  1. **`logger: false, debug: false`, escritos explicitamente.** Son los
 *     valores por omision de nodemailer y aun asi se declaran: con `debug: true`
 *     la libreria vuelca la conversacion SMTP COMPLETA a la consola —
 *     `RCPT TO:<correo-de-la-persona>` y el `AUTH` del relevo en base64. Un
 *     `true` copiado de un ejemplo de internet convierte el criterio 3 de esta
 *     feature en una fuga de correos **y** de la credencial. Es el canal 2 del
 *     inventario de fugas, y tiene su prueba.
 *
 *  2. **Sin `pool`.** Sin conexiones persistentes no quedan manijas abiertas que
 *     impidan a Jest terminar. Aun asi `MailModule` cierra el transporte en
 *     `onModuleDestroy`: es gratis, y es la leccion que ya costo una sesion con
 *     `AUTH_POOL` ("Jest did not exit one second after the test run").
 *
 *  3. **`auth` SOLO si hay `MAIL_USER`.** Mandar
 *     `auth: { user: undefined, pass: undefined }` hace que nodemailer intente
 *     autenticar con vacios contra un relevo que no lo pide, y el envio falla
 *     con un error de SMTP que no apunta a nada. Un relevo interno sin
 *     autenticacion es un caso legitimo, no un descuido.
 */
export function opcionesDeTransporte(config: ConfiguracionDeCorreo): SMTPTransportOptions {
  return {
    host: config.MAIL_HOST,
    port: config.MAIL_PORT,
    secure: config.MAIL_SECURE,
    auth:
      config.MAIL_USER === undefined
        ? undefined
        : { user: config.MAIL_USER, pass: config.MAIL_PASSWORD },
    logger: false,
    debug: false,
  };
}
