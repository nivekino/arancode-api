import type { LoggerService } from '@nestjs/common';
import type { SendMailOptions } from 'nodemailer';
import { ErrorDeCorreo, MailService, type TransporteDeCorreo } from './mail.service';

/**
 * Bateria T6-T9 del diseno (`progress/design_restablecimiento_de_contrasena.md`
 * seccion 5). Cubre los canales 3 y 4 del inventario de fugas del criterio 3.
 *
 * Datos: TODO inventado, dominio `example.test`. Nunca un correo de la base.
 */
const DESTINATARIO = 'persona@example.test';
const REMITENTE = 'arancode <no-reply@example.test>';
const ASUNTO = 'Restablece tu contrasena de arancode';
const TEXTO = 'Cuerpo de prueba.';
const HTML = '<p>Cuerpo de prueba.</p>';

const MENSAJE = {
  para: DESTINATARIO,
  asunto: ASUNTO,
  texto: TEXTO,
  html: HTML,
};

/**
 * Serializa cualquier valor a texto SIN perder nada: de un `Error` toma tambien
 * las propiedades no enumerables (`message`, `stack`) y las que nodemailer le
 * cuelga (`code`, `rejected`, `envelope`).
 *
 * Es lo que permite afirmar "el correo no aparece por NINGUN lado": una
 * comprobacion contra `error.message` a secas dejaria pasar la direccion
 * escondida en `rejected` o en el `stack`.
 */
function comoTexto(valor: unknown): string {
  if (valor instanceof Error) {
    return JSON.stringify(valor, Object.getOwnPropertyNames(valor));
  }
  if (typeof valor === 'string') {
    return valor;
  }
  return JSON.stringify(valor);
}

/**
 * Error tal como lo entrega nodemailer cuando el relevo rechaza al
 * destinatario: la direccion aparece en el `message` Y en `rejected` Y en
 * `envelope`. Si el fixture no trajera la direccion, T8 no probaria nada.
 */
function fallaDeSmtp(): Error {
  return Object.assign(
    new Error(`Message failed: 550 5.1.1 <${DESTINATARIO}>: Recipient address rejected`),
    {
      code: 'EENVELOPE',
      responseCode: 550,
      command: 'RCPT TO',
      rejected: [DESTINATARIO],
      envelope: { from: REMITENTE, to: [DESTINATARIO] },
    },
  );
}

function crearServicio() {
  const enviados: SendMailOptions[] = [];
  const sendMail = jest.fn((opciones: SendMailOptions): Promise<unknown> => {
    enviados.push(opciones);
    return Promise.resolve({ accepted: [opciones.to] });
  });
  const close = jest.fn((): void => undefined);
  const transporte: TransporteDeCorreo = { sendMail, close };

  // Todo lo que pase por el logger queda aplanado a texto: es sobre esta lista
  // sobre la que se afirma que ni el correo ni el token quedaron registrados.
  const registrado: string[] = [];
  const anotar = (mensaje: unknown, ...extra: unknown[]): void => {
    registrado.push([mensaje, ...extra].map(comoTexto).join(' '));
  };
  const logger: LoggerService = {
    log: jest.fn(anotar),
    warn: jest.fn(anotar),
    error: jest.fn(anotar),
  };

  return {
    servicio: new MailService(transporte, REMITENTE, logger),
    sendMail,
    registrado,
  };
}

describe('MailService.enviar', () => {
  it('envia el mensaje al destinatario con el remitente de MAIL_FROM', async () => {
    const { servicio, sendMail } = crearServicio();

    await servicio.enviar(MENSAJE);

    expect(sendMail).toHaveBeenCalledWith({
      from: REMITENTE,
      to: DESTINATARIO,
      subject: ASUNTO,
      text: TEXTO,
      html: HTML,
    });
  });

  /**
   * Criterio 3. Winston escribe a archivo rotado: lo que se loguea QUEDA EN
   * DISCO (acoplamiento #19) — 14 dias en `logs/arancode-*.log` y 30 en
   * `logs/error-*.log`. Un `logger.log(\`enviado a ${para}\`)` de depuracion deja
   * ahi el correo de una persona.
   */
  it('no registra en el log el destinatario del mensaje', async () => {
    const { servicio, sendMail, registrado } = crearServicio();

    await servicio.enviar(MENSAJE);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(registrado.join(' | ')).not.toContain(DESTINATARIO);
  });

  /**
   * Criterio 3, canal 3 — y la primera barrera del canal 4. Cuando
   * `sendResetPassword` lanza, better-auth hace
   * `logger.error("Failed to run background task:", e)` con el OBJETO DE ERROR
   * COMPLETO. Si ese objeto fuera el de nodemailer, la direccion saldria por
   * `message`, por `rejected` y por `envelope` a la vez.
   */
  it('convierte un fallo de SMTP en un error que no cita el correo del destinatario', async () => {
    const { servicio, sendMail } = crearServicio();
    sendMail.mockRejectedValueOnce(fallaDeSmtp());

    const error = await servicio.enviar(MENSAJE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorDeCorreo);
    expect(comoTexto(error)).not.toContain(DESTINATARIO);
  });

  /**
   * Sanear no es cegar: sin el codigo de SMTP nadie puede distinguir "el relevo
   * rechazo la credencial" (EAUTH) de "el buzon no existe" (EENVELOPE), y la
   * unica salida seria volver a encender `debug`.
   */
  it('conserva el codigo de SMTP en el error para poder diagnosticar sin el correo', async () => {
    const { servicio, sendMail } = crearServicio();
    sendMail.mockRejectedValueOnce(fallaDeSmtp());

    const error = await servicio.enviar(MENSAJE).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'EENVELOPE', responseCode: 550 });
  });
});
