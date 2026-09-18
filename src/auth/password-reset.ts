import type { LoggerService } from '@nestjs/common';
import { ErrorDeCorreo, type MailService, type MensajeDeCorreo } from '../mail/mail.service';

/**
 * Lo que better-auth entrega a `sendResetPassword`. Su `url` apunta a la API y
 * **este modulo la ignora** (ver `crearSendResetPassword`).
 */
export interface DatosDeRestablecimiento {
  user: { id: string; email: string };
  url: string;
  token: string;
}

/** La forma exacta del callback que consume `emailAndPassword`. */
export type EnviarRestablecimiento = (datos: DatosDeRestablecimiento) => Promise<void>;

export interface DependenciasDeRestablecimiento {
  correo: Pick<MailService, 'enviar'>;
  logger: LoggerService;
  /** `PASSWORD_RESET_URL`: la ruta del FRONT, decidida por el servidor. */
  urlDelFront: string;
  /** `PASSWORD_RESET_TOKEN_TTL_MINUTES`, para que el texto y el token coincidan. */
  minutos: number;
}

/**
 * Arma el enlace que recibe la persona: `${PASSWORD_RESET_URL}?token=<token>`.
 *
 * Con `URL` + `searchParams.set` y no concatenando cadenas: asi el token queda
 * codificado y no hay forma de que un caracter especial rompa el enlace o se
 * cuele en otro parametro.
 *
 * **El enlace lleva el token y nada mas.** Ni el correo ni el `id` del usuario:
 * lo que va en la barra de direcciones del front viaja en la cabecera `Referer`
 * hacia cualquier recurso de terceros que cargue esa pagina.
 */
export function construirEnlaceDeRestablecimiento(urlDelFront: string, token: string): string {
  const enlace = new URL(urlDelFront);
  enlace.searchParams.set('token', token);
  return enlace.toString();
}

/**
 * Escapa lo que se interpola en el HTML del correo.
 *
 * No es higiene de mas: el enlace lleva `?token=...` y, si `PASSWORD_RESET_URL`
 * trae ya un parametro propio, el separador `&` sin escapar deja un HTML
 * invalido que algunos clientes de correo parten a la mitad — el sintoma es un
 * enlace que no funciona para unas personas y si para otras, que es de lo mas
 * caro de diagnosticar. Escapar aqui es tambien lo que impide que un valor de
 * configuracion mal capturado se convierta en marcado dentro del mensaje.
 */
function escaparHtml(valor: string): string {
  // El `&` va PRIMERO: al reves se escaparian los `&` que introducen los demas.
  return valor
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Texto del correo. **Es el unico lugar donde vive**: asunto, cuerpo plano y
 * cuerpo HTML. Es la propuesta del §4.2 del diseno, aprobada por Kevin como
 * decision de negocio y pendiente de su revision de redaccion — por eso esta
 * concentrada aqui y no repartida entre plantillas.
 *
 * **Sin imagenes remotas, sin rastreadores y sin recursos de terceros.** Un
 * pixel de seguimiento en este correo manda la URL —con el token dentro— al
 * servidor de otra empresa. Por lo mismo no hay motor de plantillas ni marca: el
 * HTML es una lista de parrafos y un enlace.
 */
export function mensajeDeRestablecimiento(
  enlace: string,
  minutos: number,
): Omit<MensajeDeCorreo, 'para'> {
  const vigencia = `El enlace vence en ${minutos} minutos y solo se puede usar una vez.`;
  const aclaracion = 'Si tu no lo pediste, ignora este mensaje: tu contraseña no cambia.';

  return {
    asunto: 'Restablece tu contraseña de arancode',
    texto: [
      'Recibimos una solicitud para restablecer tu contraseña de arancode.',
      '',
      'Abre este enlace para elegir una nueva:',
      enlace,
      '',
      vigencia,
      aclaracion,
    ].join('\n'),
    html: [
      '<p>Recibimos una solicitud para restablecer tu contraseña de arancode.</p>',
      `<p><a href="${escaparHtml(enlace)}">Elegir una contraseña nueva</a></p>`,
      `<p>${escaparHtml(vigencia)}</p>`,
      `<p>${escaparHtml(aclaracion)}</p>`,
    ].join('\n'),
  };
}

/** El codigo de SMTP, cuando el error ya viene saneado por `MailService`. */
function codigoDe(error: unknown): string {
  if (error instanceof ErrorDeCorreo) {
    return error.code ?? 'sin codigo';
  }
  return 'desconocido';
}

/**
 * Fabrica del callback que consume better-auth.
 *
 * **Ignora `datos.url` a proposito.** La `url` de la libreria es
 * `${AUTH_BASE_URL}/api/auth/reset-password/<token>?callbackURL=<redirectTo>`:
 * apunta a la API, que despues rebota al front con un 302. Tres motivos para
 * descartarla, en orden de peso:
 *
 *  1. Con ella, el destino final sale de `redirectTo`, que viene del cuerpo de
 *     una peticion **publica y sin sesion**. `originCheck` lo acota a los
 *     origenes de confianza, pero la superficie sigue existiendo; con una
 *     variable de entorno no existe.
 *  2. Un salto menos. Cada redireccion es un lugar mas donde el token viaja
 *     dentro de una **URL**, y las URL terminan en registros de acceso, en el
 *     historial del navegador y en la cabecera `Referer`.
 *  3. El rebote de la libreria **exige** `callbackURL`; sin el redirige a
 *     `/error`. Es decir, usar su `url` obligaria al front a mandar
 *     `redirectTo` — justo lo que el punto 1 evita.
 *
 * **Criterio 3, canal 1.** Lo que esta funcion registra no lleva NINGUN
 * identificador: ni el correo, ni el `user.id`, ni el token, ni el enlace.
 * Winston escribe a archivo rotado (acoplamiento #19): lo que se loguee aqui
 * queda 14 dias en `logs/arancode-*.log` y 30 en `logs/error-*.log`.
 *
 * **Criterio 3, canal 4.** El error que propaga tambien va saneado: cuando este
 * callback lanza, `runInBackgroundOrAwait` de better-auth hace
 * `logger.error("Failed to run background task:", e)` con el objeto completo.
 * Se propaga —en vez de tragarselo— para que el fallo se vea; lo que no se
 * propaga es el contenido.
 */
export function crearSendResetPassword(
  deps: DependenciasDeRestablecimiento,
): EnviarRestablecimiento {
  return async (datos: DatosDeRestablecimiento): Promise<void> => {
    const enlace = construirEnlaceDeRestablecimiento(deps.urlDelFront, datos.token);
    const mensaje = mensajeDeRestablecimiento(enlace, deps.minutos);

    try {
      await deps.correo.enviar({ para: datos.user.email, ...mensaje });
      deps.logger.log('Se envio un enlace de restablecimiento de contraseña.');
    } catch (error) {
      deps.logger.error(
        `Fallo el envio de un enlace de restablecimiento de contraseña (code=${codigoDe(error)}).`,
      );
      /**
       * NO se adjunta `cause`, y es deliberado. El error original puede traer la
       * direccion del destinatario en `message`, en `rejected` y en `envelope`
       * (asi los entrega nodemailer), y este error entero es lo que
       * `runInBackgroundOrAwait` de better-auth pasa a `logger.error(...)`.
       * Encadenarlo devolveria al log justo lo que el criterio 3 saca de ahi.
       * El diagnostico no se pierde: el `code` ya quedo registrado arriba.
       */
      // eslint-disable-next-line preserve-caught-error -- ver el comentario de arriba: el error original lleva el correo del destinatario
      throw new Error('no se pudo enviar el enlace de restablecimiento de contraseña');
    }
  };
}
