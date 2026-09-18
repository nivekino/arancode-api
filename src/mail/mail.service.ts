import { Inject, Injectable } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import type { NodemailerError, SendMailOptions } from 'nodemailer';
import { APP_LOGGER } from '../common/logger/logger.tokens';
import { MAIL_REMITENTE, MAIL_TRANSPORT } from './mail.tokens';

/**
 * Superficie minima de nodemailer que este servicio consume. Se declara aqui —
 * en vez de inyectar `Transporter` completo — para poder mockearla en los specs
 * con dos metodos, sin depender de las sobrecargas del tipo real. Mismo criterio
 * que `WinstonLike`.
 */
export interface TransporteDeCorreo {
  sendMail(mensaje: SendMailOptions): Promise<unknown>;
  close(): void;
}

/** Un mensaje, en los terminos del dominio. Texto plano **y** HTML, siempre. */
export interface MensajeDeCorreo {
  para: string;
  asunto: string;
  texto: string;
  html: string;
}

/**
 * El error que este servicio deja salir. **Es el canal 3 del inventario de
 * fugas del criterio 3.**
 *
 * Los errores de nodemailer traen la direccion del destinatario en `message`
 * (`"550 5.1.1 <persona@…>: Recipient address rejected"`), en `rejected` y en
 * `envelope` — las tres a la vez. Y cuando `sendResetPassword` lanza,
 * `runInBackgroundOrAwait` de better-auth hace
 * `logger.error("Failed to run background task:", e)` con el OBJETO COMPLETO.
 * Dejar pasar el error original es publicar el correo de una persona en stdout,
 * que en un contenedor es un log.
 *
 * Conserva `code` y `responseCode` y nada mas: sanear no es cegar. Sin el codigo
 * nadie distingue "el relevo rechazo la credencial" (`EAUTH`) de "el buzon no
 * existe" (`EENVELOPE`), y la unica salida seria volver a encender `debug`.
 */
export class ErrorDeCorreo extends Error {
  constructor(
    readonly code: string | undefined,
    readonly responseCode: number | undefined,
  ) {
    super('el envio de correo fallo');
    this.name = 'ErrorDeCorreo';
  }
}

/** Extrae SOLO los dos campos diagnosticos de un error de nodemailer. */
function datosDeSmtp(error: unknown): {
  code: string | undefined;
  responseCode: number | undefined;
} {
  if (!(error instanceof Error)) {
    return { code: undefined, responseCode: undefined };
  }
  const deNodemailer = error as NodemailerError;
  return { code: deNodemailer.code, responseCode: deNodemailer.responseCode };
}

/**
 * El UNICO lugar del repositorio que habla con nodemailer.
 *
 * Que sea uno solo es lo que hace auditable el criterio 3: hay un unico punto
 * donde un `logger.log(mensaje)` cómodo podria dejar un correo en
 * `logs/arancode-*.log` durante 14 dias (acoplamiento #19).
 */
@Injectable()
export class MailService {
  constructor(
    @Inject(MAIL_TRANSPORT)
    private readonly transporte: TransporteDeCorreo,
    @Inject(MAIL_REMITENTE)
    private readonly remitente: string,
    @Inject(APP_LOGGER)
    private readonly logger: LoggerService,
  ) {}

  /**
   * Envia un mensaje. En el camino feliz **no registra nada**: el destinatario
   * es un dato de contacto de una persona y no tiene por que quedar en disco.
   *
   * En el camino de error registra el codigo de SMTP —y solo el codigo— y lanza
   * un `ErrorDeCorreo` ya saneado.
   */
  async enviar(mensaje: MensajeDeCorreo): Promise<void> {
    try {
      await this.transporte.sendMail({
        from: this.remitente,
        to: mensaje.para,
        subject: mensaje.asunto,
        text: mensaje.texto,
        html: mensaje.html,
      });
    } catch (error) {
      const { code, responseCode } = datosDeSmtp(error);
      this.logger.error(
        `Fallo el envio de un correo (code=${code ?? 'sin codigo'}, responseCode=${responseCode ?? 'sin codigo'}).`,
      );
      throw new ErrorDeCorreo(code, responseCode);
    }
  }
}
