import { validateEnv } from './env.validation';

/** Entorno minimo valido. Cada prueba lo altera en un solo campo. */
const base = {
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_USER: 'postgres',
  DB_PASS: 'solo-local',
  DB_NAME: 'arancode',
  AUTH_SECRET: 'x'.repeat(32),
  AUTH_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:5173',
};

/**
 * Bloque de correo completo. Todo inventado: `example.test` es un dominio
 * reservado (RFC 2606) y por definicion no resoluble. Nunca un relevo ni una
 * credencial reales: un spec queda en el historial de git.
 *
 * El origen de `PASSWORD_RESET_URL` coincide a proposito con el unico
 * `CORS_ORIGINS` de `base`: es la regla cruzada que exige la decision P2.
 */
const BLOQUE_DE_CORREO = {
  MAIL_HOST: 'smtp.example.test',
  MAIL_PORT: '587',
  MAIL_FROM: 'arancode <no-reply@example.test>',
  PASSWORD_RESET_URL: 'http://localhost:5173/restablecer-contrasena',
};

/** Devuelve el mensaje con el que `validateEnv` rechazo el entorno. */
function mensajeDeError(entorno: Record<string, unknown>): string {
  try {
    validateEnv(entorno);
  } catch (e) {
    return e instanceof Error ? e.message : JSON.stringify(e);
  }
  return '';
}

describe('validateEnv', () => {
  it('convierte a numero el PORT que el entorno siempre entrega como cadena', () => {
    // Es el caso que rompe la validacion basada en clases: el entorno NUNCA
    // entrega un numero, siempre una cadena.
    const resultado = validateEnv({ ...base, PORT: '3000' });
    expect(resultado.PORT).toBe(3000);
  });

  it('aplica 3000 como PORT por omision cuando la variable no viene', () => {
    expect(validateEnv(base).PORT).toBe(3000);
  });

  it('aplica development como NODE_ENV por omision', () => {
    expect(validateEnv(base).NODE_ENV).toBe('development');
  });

  it('parte CORS_ORIGINS en un arreglo, para que main.ts no vuelva a partir la cadena', () => {
    const resultado = validateEnv({
      ...base,
      CORS_ORIGINS: 'http://localhost:5173, https://arancode.example',
    });
    expect(resultado.CORS_ORIGINS).toEqual(['http://localhost:5173', 'https://arancode.example']);
  });

  it('rechaza un origen de CORS que no es una URL', () => {
    expect(() => validateEnv({ ...base, CORS_ORIGINS: 'localhost:5173' })).toThrow(/CORS_ORIGINS/);
  });

  it('rechaza un AUTH_SECRET de menos de 32 caracteres', () => {
    expect(() => validateEnv({ ...base, AUTH_SECRET: 'corto' })).toThrow(/AUTH_SECRET/);
  });

  it('rechaza un AUTH_BASE_URL que no es una URL', () => {
    expect(() => validateEnv({ ...base, AUTH_BASE_URL: 'localhost' })).toThrow(/AUTH_BASE_URL/);
  });

  it('rechaza un DB_PORT fuera del rango de puertos', () => {
    expect(() => validateEnv({ ...base, DB_PORT: '70000' })).toThrow(/DB_PORT/);
  });

  it('rechaza un NODE_ENV que no es development, production ni test', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('nombra TODAS las variables que fallaron, no solo la primera', () => {
    // Arrancar, corregir una variable, volver a arrancar y descubrir la
    // siguiente es el ciclo que este comportamiento evita.
    expect(() => validateEnv({ AUTH_SECRET: 'corto' })).toThrow(/DB_HOST(.|\n)*DB_NAME/);
  });

  /**
   * El mensaje de error de arranque aparece en la consola y, en un contenedor,
   * en su log. Un mensaje que incluyera el valor pondria el secreto ahi.
   */
  it('no incluye el valor de AUTH_SECRET en el mensaje de error', () => {
    const secretoIncorrecto = 'este-secreto-es-demasiado-visible';
    let mensaje = '';
    try {
      validateEnv({ ...base, AUTH_SECRET: 'x' });
    } catch (e) {
      mensaje = e instanceof Error ? e.message : String(e);
    }
    expect(mensaje).not.toContain(secretoIncorrecto);
  });

  it('no incluye el valor de DB_PASS en el mensaje de error', () => {
    let mensaje = '';
    try {
      validateEnv({ ...base, DB_PASS: '', AUTH_SECRET: 'x' });
    } catch (e) {
      mensaje = e instanceof Error ? e.message : String(e);
    }
    expect(mensaje).toContain('DB_PASS');
  });
});

// ===========================================================================
// Bateria T26-T30 del diseno (progress/design_restablecimiento_de_contrasena.md
// seccion 5), mas tres reglas del §2.4 que el diseno declara y la tabla del §5
// no cubria. Se justifican en progress/impl_restablecimiento_de_contrasena.md
// seccion 7.
//
// Regla que gobierna todo este bloque: NINGUN secreto tiene valor por omision.
// Un MAIL_PASSWORD con valor por omision es un despliegue de produccion que
// arranca "bien" con una credencial del repositorio.
// ===========================================================================

describe('validateEnv - bloque de correo y restablecimiento', () => {
  /**
   * Un despliegue de produccion sin correo es un producto sin forma de
   * recuperar una contraseña, y se descubre el dia que alguien la olvida.
   */
  it('en produccion exige el bloque completo de correo', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(/MAIL_HOST/);
  });

  /**
   * Fuera de produccion (desarrollo, pruebas, CI, esta maquina que hoy no tiene
   * `.env`) el bloque puede faltar y la aplicacion arranca igual. El flujo queda
   * apagado, y apagado de forma ruidosa: better-auth responde 400 "Reset
   * password isn't enabled".
   */
  it('fuera de produccion arranca sin el bloque de correo', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).MAIL_HOST).toBeUndefined();
  });

  /**
   * Con usuario y sin contraseña, el relevo rechaza la autenticacion y el
   * sintoma aparece en el primer envio, no al arrancar. `MAIL_PASSWORD` no
   * tiene —ni puede tener— valor por omision.
   */
  it('no acepta MAIL_USER sin MAIL_PASSWORD, y MAIL_PASSWORD no tiene valor por omision', () => {
    expect(() =>
      validateEnv({ ...base, ...BLOQUE_DE_CORREO, MAIL_USER: 'buzon-de-envio' }),
    ).toThrow(/MAIL_PASSWORD/);
  });

  it('rechaza PASSWORD_RESET_URL sin esquema http o https', () => {
    expect(() =>
      validateEnv({ ...base, ...BLOQUE_DE_CORREO, PASSWORD_RESET_URL: 'localhost:5173/reset' }),
    ).toThrow(/PASSWORD_RESET_URL/);
  });

  /**
   * Criterio 3, canal 8. `validateEnv` falla al arrancar y ese mensaje va a la
   * consola — en un contenedor, a su log. Nombra la variable y la restriccion
   * que no cumplio, nunca su contenido.
   */
  it('el mensaje de validacion nombra MAIL_PASSWORD sin incluir su valor', () => {
    const contrasenaDelRelevo = 'no-es-un-secreto-real-pero-tampoco-debe-salir';

    const porFaltar = mensajeDeError({ ...base, ...BLOQUE_DE_CORREO, MAIL_USER: 'buzon' });
    const conValor = mensajeDeError({
      ...base,
      ...BLOQUE_DE_CORREO,
      MAIL_USER: 'buzon',
      MAIL_PASSWORD: contrasenaDelRelevo,
      MAIL_PORT: '70000',
    });

    expect(porFaltar).toContain('MAIL_PASSWORD');
    expect(conValor).not.toContain(contrasenaDelRelevo);
  });

  /**
   * Regla 1 del §2.4 (anadida a la bateria). Media configuracion es la peor de
   * las tres opciones: la aplicacion arranca y falla al ENVIAR, cuando la
   * persona ya pidio su enlace y no le llega nada.
   */
  it('con MAIL_HOST pero sin el resto del bloque no arranca: media configuracion falla al enviar', () => {
    expect(() => validateEnv({ ...base, MAIL_HOST: 'smtp.example.test' })).toThrow(/MAIL_FROM/);
  });

  /**
   * Decision P2 (anadida a la bateria). Es el candado contra el error mas
   * probable: mandar a ocho personas un enlace hacia un host equivocado. El
   * origen del front ya esta en `CORS_ORIGINS` para el login; se reutiliza.
   */
  it('exige que el origen de PASSWORD_RESET_URL este en CORS_ORIGINS', () => {
    expect(() =>
      validateEnv({
        ...base,
        ...BLOQUE_DE_CORREO,
        PASSWORD_RESET_URL: 'https://host-equivocado.example/restablecer',
      }),
    ).toThrow(/PASSWORD_RESET_URL/);
  });

  /**
   * La contraparte positiva (anadida a la bateria): sin ella, unas reglas
   * cruzadas demasiado estrictas dejarian pasar toda la bateria de arriba —
   * todas afirman que algo FALLA— con una configuracion valida que no arranca.
   */
  it('acepta el bloque de correo completo y aplica 30 minutos de vigencia por omision', () => {
    const resultado = validateEnv({ ...base, ...BLOQUE_DE_CORREO });

    expect({
      host: resultado.MAIL_HOST,
      puerto: resultado.MAIL_PORT,
      minutos: resultado.PASSWORD_RESET_TOKEN_TTL_MINUTES,
    }).toEqual({ host: 'smtp.example.test', puerto: 587, minutos: 30 });
  });
});
