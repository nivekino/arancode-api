import * as bcrypt from 'bcrypt';
import { BCRYPT_SALT_ROUNDS, normalizarPrefijoBcrypt } from './auth.config';

const CLAVE = 'clave-de-prueba-del-spec';

/**
 * Hash con el prefijo `$2y$`, como los que hay en la tabla de usuarios.
 *
 * Se GENERA en cada corrida en vez de pegar uno real de la base, por dos razones:
 *
 *  1. **Seguridad de datos.** Un hash de la base es la credencial real de una
 *     persona. Pegarlo aqui lo pondria en el repositorio, en el historial de git
 *     y en cualquier copia del proyecto — para probar una funcion que solo
 *     manipula cuatro caracteres del prefijo.
 *  2. La prueba se vuelve autocontenida: no depende de conocer la contraseña en
 *     claro de ningun usuario.
 *
 * La simulacion es exacta: `$2y$` y `$2b$` son el MISMO algoritmo con el mismo
 * costo, y solo se distinguen por esa etiqueta (de ahi que reetiquetar funcione).
 * Asi que un hash de bcrypt de Node con el prefijo reescrito a `$2y$` es, byte a
 * byte, identico a uno con prefijo `2y` generado con esa sal.
 */
async function hashConPrefijo2y(clave: string): Promise<string> {
  const hash = await bcrypt.hash(clave, BCRYPT_SALT_ROUNDS);
  return `$2y$${hash.slice(4)}`;
}

describe('normalizarPrefijoBcrypt', () => {
  /**
   * Es la pieza que decide si los 8 usuarios con hash `2y` pueden entrar. `2y` y
   * `2b` son el MISMO algoritmo con el mismo costo y solo se distinguen por la
   * etiqueta, pero `bcrypt.compare` de Node rechaza el prefijo que no reconoce
   * **devolviendo false, no lanzando**. Sin esta funcion el sintoma es
   * "contraseña incorrecta": parece que esos usuarios olvidaron su clave.
   */
  it('reetiqueta el prefijo 2y como 2b', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    expect(normalizarPrefijoBcrypt(hash2y).startsWith('$2b$')).toBe(true);
  });

  it('deja intacto un hash que ya viene con prefijo 2b', () => {
    const hash2b = '$2b$10$abcdefghijklmnopqrstuv';
    expect(normalizarPrefijoBcrypt(hash2b)).toBe(hash2b);
  });

  it('deja intacto un hash con prefijo 2a', () => {
    const hash2a = '$2a$10$abcdefghijklmnopqrstuv';
    expect(normalizarPrefijoBcrypt(hash2a)).toBe(hash2a);
  });

  it('conserva el costo y la sal: solo cambia los cuatro primeros caracteres', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    expect(normalizarPrefijoBcrypt(hash2y).slice(4)).toBe(hash2y.slice(4));
  });

  /**
   * La prueba que de verdad importa: que un hash con prefijo `2y`, ya
   * normalizado, VERIFIQUE la contraseña original con la libreria de Node. Sin
   * esta, las de arriba solo confirmarian que una cadena se transformo.
   */
  it('permite que bcrypt de Node verifique la contraseña original de un hash 2y', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare(CLAVE, normalizarPrefijoBcrypt(hash2y))).resolves.toBe(true);
  });

  it('sigue rechazando la contraseña equivocada tras normalizar el prefijo', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare('otra-clave', normalizarPrefijoBcrypt(hash2y))).resolves.toBe(
      false,
    );
  });

  /**
   * Demuestra POR QUE la normalizacion hace falta, y es la prueba negativa del
   * conjunto: sin ella la comparacion falla **con la contraseña correcta**, y
   * devolviendo false — no lanzando. Es lo que haria pensar que esos usuarios
   * olvidaron su clave.
   */
  it('sin normalizar, bcrypt de Node NO reconoce el prefijo 2y y devuelve false', async () => {
    const hash2y = await hashConPrefijo2y(CLAVE);

    await expect(bcrypt.compare(CLAVE, hash2y)).resolves.toBe(false);
  });
});

describe('BCRYPT_SALT_ROUNDS', () => {
  /**
   * El costo es una decision de negocio y vive en un solo lugar. 10 es el costo
   * con el que estan hechos los hashes que ya existen en la base.
   */
  it('es 10, el mismo costo de los hashes que ya existen en la base', () => {
    expect(BCRYPT_SALT_ROUNDS).toBe(10);
  });

  it('produce hashes que la propia libreria verifica', async () => {
    const hash = await bcrypt.hash('clave-de-prueba', BCRYPT_SALT_ROUNDS);
    await expect(bcrypt.compare('clave-de-prueba', hash)).resolves.toBe(true);
  });

  /**
   * bcrypt lee el costo del PROPIO hash al comparar. Es lo que permite subir el
   * costo en el futuro sin invalidar los hashes ya existentes, y por eso el
   * numero se puede cambiar sin reprocesar nada.
   */
  it('escribe el costo dentro del hash, que es lo que permite subirlo sin romper los viejos', async () => {
    const hash = await bcrypt.hash('x', BCRYPT_SALT_ROUNDS);
    expect(hash).toContain(`$${String(BCRYPT_SALT_ROUNDS)}$`);
  });
});
