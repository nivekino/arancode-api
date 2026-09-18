/**
 * Token de inyeccion del transporte SMTP.
 *
 * Se usa un token propio —y no la clase de nodemailer— para que `MailService`
 * dependa de la interfaz minima `TransporteDeCorreo` (`sendMail` + `close`) y
 * sus specs la mockeen sin abrir un socket ni depender de las sobrecargas del
 * tipo real. Mismo criterio que `WinstonLike` en `winston-logger.service.ts`.
 */
export const MAIL_TRANSPORT = 'MAIL_TRANSPORT';

/**
 * Token de inyeccion del remitente (`MAIL_FROM`).
 *
 * Va aparte del transporte porque no es parte de la conexion: es contenido del
 * mensaje. Inyectarlo resuelto evita que `MailService` lea `process.env` o
 * cargue el `ConfigService` entero para una sola cadena.
 */
export const MAIL_REMITENTE = 'MAIL_REMITENTE';
