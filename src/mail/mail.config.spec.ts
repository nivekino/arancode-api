import type { EnvironmentVariables } from '../config/env.validation';
import { hayCorreoConfigurado, opcionesDeTransporte } from './mail.config';

/**
 * Bateria T1-T5 del diseno (`progress/design_restablecimiento_de_contrasena.md`
 * seccion 5).
 *
 * Datos: TODO inventado. Dominio `example.test` (reservado por la RFC 2606 y por
 * definicion no resoluble) y una contrasena literal que dice lo que es. Nunca un
 * relevo, un correo ni una credencial reales: un spec queda en el historial de
 * git para siempre.
 *
 * ⚠️ Los fixtures se declaran con `satisfies EnvironmentVariables` y NO con
 * anotacion de tipo: con la anotacion, `no-misused-spread` marca el `...` de
 * abajo y el hook `PostToolUse` (que corre `eslint --fix` en cada guardado)
 * deja el archivo tocado. Acoplamiento #14.
 */
const SIN_CORREO = {
  NODE_ENV: 'test',
  PORT: 3000,
  DB_HOST: 'localhost',
  DB_PORT: 5432,
  DB_USER: 'postgres',
  DB_PASS: 'solo-local',
  DB_NAME: 'arancode',
  AUTH_SECRET: 'x'.repeat(32),
  AUTH_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: ['http://localhost:5173'],
  // MAIL_SECURE tiene valor por omision en el esquema, asi que despues de
  // validar SIEMPRE trae un booleano: no es opcional en el tipo de salida.
  MAIL_SECURE: false,
  PASSWORD_RESET_TOKEN_TTL_MINUTES: 30,
} satisfies EnvironmentVariables;

const CON_CORREO = {
  ...SIN_CORREO,
  MAIL_HOST: 'smtp.example.test',
  MAIL_PORT: 587,
  MAIL_SECURE: false,
  MAIL_FROM: 'arancode <no-reply@example.test>',
  PASSWORD_RESET_URL: 'http://localhost:5173/restablecer-contrasena',
} satisfies EnvironmentVariables;

describe('hayCorreoConfigurado', () => {
  /**
   * `MAIL_HOST` es el interruptor de la feature: sin el, `auth.config.ts` NO
   * registra `sendResetPassword` y better-auth responde 400 "Reset password
   * isn't enabled". Apagado ruidoso: entre fallar fuerte y mentir suave (un 200
   * "revisa tu correo" sin correo enviado), falla fuerte.
   */
  it('sin MAIL_HOST no hay correo configurado', () => {
    expect(hayCorreoConfigurado(SIN_CORREO)).toBe(false);
  });

  it('con el bloque de correo completo hay correo configurado', () => {
    expect(hayCorreoConfigurado(CON_CORREO)).toBe(true);
  });
});

describe('opcionesDeTransporte', () => {
  /**
   * Criterio 3, canal 2 del inventario de fugas. Son los valores por omision de
   * nodemailer y AUN ASI se declaran por escrito: con `debug: true` la libreria
   * vuelca la conversacion SMTP completa a la consola — `RCPT TO:<correo de la
   * persona>` y el `AUTH` del relevo en base64. Un `true` copiado de un ejemplo
   * de internet convierte el criterio 3 en una fuga de correos Y de la
   * credencial.
   */
  it('el transporte declara logger y debug en false para no volcar la conversacion SMTP', () => {
    const opciones = opcionesDeTransporte(CON_CORREO);

    expect({ logger: opciones.logger, debug: opciones.debug }).toEqual({
      logger: false,
      debug: false,
    });
  });

  /**
   * Mandar `auth: { user: undefined, pass: undefined }` hace que nodemailer
   * intente autenticar con vacios contra un relevo que no lo pide, y el envio
   * falla con un error de SMTP que no apunta a nada. Un relevo interno puede no
   * pedir autenticacion: es un caso legitimo, no un descuido.
   */
  it('no manda credenciales al transporte cuando el relevo no pide autenticacion', () => {
    expect(opcionesDeTransporte(CON_CORREO).auth).toBeUndefined();
  });

  /**
   * `MAIL_SECURE` decide si el trafico va cifrado desde el primer byte (465) o
   * si se negocia con STARTTLS (587). Si el valor se quedara fijo en el codigo,
   * cambiar de relevo obligaria a recompilar.
   */
  it('traslada MAIL_SECURE al transporte, que es lo que decide si el trafico va cifrado', () => {
    const opciones = opcionesDeTransporte({ ...CON_CORREO, MAIL_SECURE: true, MAIL_PORT: 465 });

    expect(opciones.secure).toBe(true);
  });
});
