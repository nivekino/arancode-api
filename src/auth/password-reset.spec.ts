import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { LoggerService } from '@nestjs/common';
import type { MensajeDeCorreo } from '../mail/mail.service';
import {
  construirEnlaceDeRestablecimiento,
  crearSendResetPassword,
  mensajeDeRestablecimiento,
} from './password-reset';

/**
 * Bateria T10-T18 del diseno (`progress/design_restablecimiento_de_contrasena.md`
 * seccion 5), mas dos candados anadidos y justificados en
 * `progress/impl_restablecimiento_de_contrasena.md` seccion 7.
 *
 * Datos: TODO inventado. El token es literalmente `tok-de-prueba` y el correo
 * vive en `example.test`. Un token o un correo reales pegados aqui quedarian en
 * el historial de git — que es justo lo que el criterio 3 evita en los logs.
 */
const TOKEN = 'tok-de-prueba';
const ID_DE_USUARIO = 'usr-de-prueba';
const DESTINATARIO = 'persona@example.test';
const URL_DEL_FRONT = 'http://localhost:5173/restablecer-contrasena';
const URL_DE_LA_API = `http://localhost:3000/api/auth/reset-password/${TOKEN}?callbackURL=`;
const MINUTOS = 30;

const DATOS = {
  user: { id: ID_DE_USUARIO, email: DESTINATARIO },
  url: URL_DE_LA_API,
  token: TOKEN,
};

/** Ver la nota de `mail.service.spec.ts`: serializa sin perder nada. */
function comoTexto(valor: unknown): string {
  if (valor instanceof Error) {
    return JSON.stringify(valor, Object.getOwnPropertyNames(valor));
  }
  if (typeof valor === 'string') {
    return valor;
  }
  return JSON.stringify(valor);
}

function crearEntorno() {
  const enviados: MensajeDeCorreo[] = [];
  const enviar = jest.fn((mensaje: MensajeDeCorreo): Promise<void> => {
    enviados.push(mensaje);
    return Promise.resolve();
  });

  const registrado: string[] = [];
  const anotar = (mensaje: unknown, ...extra: unknown[]): void => {
    registrado.push([mensaje, ...extra].map(comoTexto).join(' '));
  };
  const logger: LoggerService = {
    log: jest.fn(anotar),
    warn: jest.fn(anotar),
    error: jest.fn(anotar),
  };

  const sendResetPassword = crearSendResetPassword({
    correo: { enviar },
    logger,
    urlDelFront: URL_DEL_FRONT,
    minutos: MINUTOS,
  });

  return { sendResetPassword, enviar, enviados, registrado };
}

/** Todo el texto que sale hacia la persona, plano y HTML juntos. */
function textoEnviado(enviados: MensajeDeCorreo[]): string {
  return enviados.map((m) => `${m.asunto} ${m.texto} ${m.html}`).join(' ');
}

/** El primer enlace http(s) que aparece en el cuerpo del mensaje enviado. */
function enlaceEnviado(enviados: MensajeDeCorreo[]): string {
  const encontrado = /https?:\/\/[^\s"'<>]+/.exec(textoEnviado(enviados));
  return encontrado?.[0] ?? '';
}

describe('construirEnlaceDeRestablecimiento', () => {
  /**
   * El enlace apunta al FRONT y lo decide el servidor. La `url` que arma
   * better-auth va a la API y rebota con un 302: cada redireccion es un lugar
   * mas donde el token viaja dentro de una URL, y las URL terminan en registros
   * de acceso, en el historial del navegador y en la cabecera `Referer`.
   */
  it('el enlace apunta al front y no a la API', () => {
    const enlace = new URL(construirEnlaceDeRestablecimiento(URL_DEL_FRONT, TOKEN));

    expect({ origen: enlace.origin, ruta: enlace.pathname }).toEqual({
      origen: 'http://localhost:5173',
      ruta: '/restablecer-contrasena',
    });
  });

  /**
   * Se arma con `URL` + `searchParams.set`, no concatenando cadenas: asi un
   * token con caracteres especiales queda codificado en vez de romper el
   * enlace.
   */
  it('el enlace lleva el token en el parametro token', () => {
    const enlace = new URL(construirEnlaceDeRestablecimiento(URL_DEL_FRONT, TOKEN));

    expect(enlace.searchParams.get('token')).toBe(TOKEN);
  });
});

describe('crearSendResetPassword', () => {
  /**
   * Criterio 2. El enlace lleva el token y NADA mas: ni el correo ni el `id`
   * del usuario. Un `?email=` en la barra de direcciones del front viaja en la
   * cabecera `Referer` hacia cualquier recurso de terceros que cargue esa
   * pagina.
   */
  it('el enlace no lleva el correo ni el id del usuario: solo el token', async () => {
    const { sendResetPassword, enviados } = crearEntorno();

    await sendResetPassword(DATOS);
    const enlace = enlaceEnviado(enviados);

    expect({
      parametros: [...new URL(enlace).searchParams.keys()],
      traeElCorreo: enlace.includes(DESTINATARIO),
      traeElId: enlace.includes(ID_DE_USUARIO),
    }).toEqual({ parametros: ['token'], traeElCorreo: false, traeElId: false });
  });

  /**
   * La `url` que entrega better-auth es
   * `${AUTH_BASE_URL}/api/auth/reset-password/<token>?callbackURL=…`, y su
   * destino final sale de `redirectTo`, que viene del cuerpo de una peticion
   * publica y sin sesion. Este diseno la descarta y arma la suya.
   */
  it('ignora la url que arma better-auth, que pasa por la API', async () => {
    const { sendResetPassword, enviados } = crearEntorno();

    await sendResetPassword(DATOS);

    expect(textoEnviado(enviados)).not.toContain('/api/auth/reset-password/');
  });

  /**
   * Criterio 3, canal 1. El evento se registra SIN ningun identificador. Un
   * `logger.log(\`enviado a ${email}: ${url}\`)` de depuracion deja correo y
   * token en `logs/arancode-*.log`, que rota y se conserva 14 dias
   * (acoplamiento #19).
   */
  it('no escribe el token ni el enlace en el log al enviar', async () => {
    const { sendResetPassword, registrado } = crearEntorno();

    await sendResetPassword(DATOS);
    const log = registrado.join(' | ');

    expect(registrado.length).toBeGreaterThan(0);
    expect(log).toEqual(expect.not.stringContaining(TOKEN));
    expect(log).toEqual(expect.not.stringContaining(URL_DEL_FRONT));
  });

  it('no escribe el correo del destinatario en el log al enviar', async () => {
    const { sendResetPassword, registrado } = crearEntorno();

    await sendResetPassword(DATOS);

    expect(registrado.length).toBeGreaterThan(0);
    expect(registrado.join(' | ')).toEqual(expect.not.stringContaining(DESTINATARIO));
  });

  /**
   * Criterio 3. El camino de error es el mas facil de descuidar: es donde la
   * tentacion de "loguear todo por si acaso" es mayor, y donde nodemailer trae
   * la direccion en tres campos a la vez.
   */
  it('cuando el envio falla, lo que se registra no contiene el token ni el correo', async () => {
    const { sendResetPassword, enviar, registrado } = crearEntorno();
    enviar.mockRejectedValueOnce(new Error('fallo el envio'));

    await sendResetPassword(DATOS).catch(() => undefined);
    const log = registrado.join(' | ');

    expect(registrado.length).toBeGreaterThan(0);
    expect(log).toEqual(expect.not.stringContaining(TOKEN));
    expect(log).toEqual(expect.not.stringContaining(DESTINATARIO));
  });

  /**
   * Criterio 3, canal 4 — el mas traicionero. `runInBackgroundOrAwait` de
   * better-auth hace `logger.error("Failed to run background task:", e)` con el
   * OBJETO DE ERROR COMPLETO (confirmado en
   * `node_modules/better-auth/dist/context/create-context.mjs`). Lo que salga de
   * aqui es lo que ese log recibe.
   */
  it('cuando el envio falla, el error que propaga a better-auth no contiene el token ni el correo', async () => {
    const { sendResetPassword, enviar } = crearEntorno();
    enviar.mockRejectedValueOnce(
      Object.assign(new Error(`550 <${DESTINATARIO}> rejected`), { rejected: [DESTINATARIO] }),
    );

    const error = await sendResetPassword(DATOS).catch((e: unknown) => e);
    const texto = comoTexto(error);

    expect(error).toBeInstanceOf(Error);
    expect(texto).toEqual(expect.not.stringContaining(TOKEN));
    expect(texto).toEqual(expect.not.stringContaining(DESTINATARIO));
  });
});

describe('mensajeDeRestablecimiento', () => {
  /**
   * Criterio 1. Los minutos salen de `PASSWORD_RESET_TOKEN_TTL_MINUTES`, no de
   * un numero escrito en la plantilla: si se separan, el correo promete una
   * vigencia que el token no tiene y la persona no entiende por que el enlace
   * ya no sirve.
   */
  it('el mensaje dice cuantos minutos dura el enlace, tomados de la configuracion', () => {
    const enlace = construirEnlaceDeRestablecimiento(URL_DEL_FRONT, TOKEN);
    const mensaje = mensajeDeRestablecimiento(enlace, 45);

    expect({
      texto: mensaje.texto.includes('45 minutos'),
      html: mensaje.html.includes('45 minutos'),
    }).toEqual({ texto: true, html: true });
  });

  /**
   * Candado anadido (no estaba en la tabla del §5, se justifica en el documento
   * de implementacion): una imagen remota o un pixel de seguimiento manda la URL
   * del correo —con el token dentro— al servidor de un tercero. Es el criterio 3
   * fuera de nuestros logs.
   */
  it('el correo no carga recursos remotos: un rastreador mandaria el enlace a un tercero', () => {
    const enlace = construirEnlaceDeRestablecimiento(URL_DEL_FRONT, TOKEN);
    const mensaje = mensajeDeRestablecimiento(enlace, MINUTOS);

    expect(mensaje.html).not.toMatch(/<img\b|background\s*[:=]|url\(/i);
  });

  /**
   * Candado anadido tras la revision del 2026-09-17. Si `PASSWORD_RESET_URL`
   * trae ya un parametro propio, el enlace queda con dos y el separador es `&`.
   * Un `&` crudo dentro de un atributo HTML es marcado invalido, y hay clientes
   * de correo que parten el enlace justo ahi: el sintoma es un enlace que falla
   * para unas personas y funciona para otras. En el cuerpo de texto plano, en
   * cambio, el enlace va SIN escapar — escaparlo ahi lo romperia de verdad.
   */
  it('el enlace del HTML va escapado, y el del texto plano no', () => {
    const enlace = construirEnlaceDeRestablecimiento(
      'https://arancode.example.test/restablecer?origen=correo',
      TOKEN,
    );
    const mensaje = mensajeDeRestablecimiento(enlace, MINUTOS);

    expect({
      htmlEscapa: mensaje.html.includes(`href="${enlace.replaceAll('&', '&amp;')}"`),
      htmlSinCrudo: !/&(?!(amp|lt|gt|quot);)/.test(mensaje.html),
      textoIntacto: mensaje.texto.includes(enlace),
    }).toEqual({ htmlEscapa: true, htmlSinCrudo: true, textoIntacto: true });
  });
});

describe('canal 6: el token no puede llegar al HttpExceptionFilter', () => {
  /**
   * Candado anadido. El `HttpExceptionFilter` global registra
   * `` `${request.method} ${request.url}` ``: si el token viajara en la URL de
   * una ruta de NestJS, quedaria en disco. Hoy no puede pasar porque el flujo lo
   * sirven las rutas de better-auth, montadas como middleware ANTES del
   * enrutador de NestJS (acoplamiento #4), y el token viaja siempre en el
   * CUERPO.
   *
   * Esta prueba es lo que impide que manana alguien "uniforme" el flujo con una
   * fachada — la alternativa que el §7.1 del diseno descarta con tres motivos.
   */
  it('ningun controlador de NestJS declara una ruta de restablecimiento de contrasena', () => {
    const rutas = controladores(join(__dirname, '..')).flatMap((archivo) =>
      [...readFileSync(archivo, 'utf8').matchAll(RUTA_DECLARADA)].map((m) => m[1] ?? ''),
    );

    expect(rutas.filter((ruta) => /password|reset|contrase/i.test(ruta))).toEqual([]);
  });
});

/** Ruta literal de un decorador de enrutado de NestJS. */
const RUTA_DECLARADA = /@(?:Controller|Get|Post|Put|Patch|Delete|All)\(\s*'([^']*)'/g;

function controladores(directorio: string): string[] {
  const encontrados: string[] = [];
  for (const entrada of readdirSync(directorio, { withFileTypes: true })) {
    const ruta = join(directorio, entrada.name);
    if (entrada.isDirectory()) {
      encontrados.push(...controladores(ruta));
    } else if (entrada.name.endsWith('.controller.ts')) {
      encontrados.push(ruta);
    }
  }
  return encontrados;
}
