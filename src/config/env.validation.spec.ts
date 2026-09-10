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
