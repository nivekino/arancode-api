import { TariffLevel } from './enums/tariff-level.enum';

/**
 * Reglas del codigo arancelario: nivel, formato y cadena de ancestros.
 *
 * Porta cuatro funciones del `app/Helpers/utils_helper.php` del origen
 * (`identifyLevel`, `formatCodeByLevel`, `getParentCodes`, `getCodeUpToLevel`) y
 * **descarta una quinta**, `get_parent_id_by_code`, que era una segunda
 * implementacion del mismo calculo y no coincidia con la primera. Dos detalles
 * medidos, no supuestos:
 *
 *   1. Su tabla de niveles usaba `/^\d{2,4}$/` para el nivel 2, que se solapa con
 *      el nivel 1 (`/^\d{1,2}$/`): un codigo de 2 digitos casaba con los dos y el
 *      resultado dependia del orden de los `elseif`.
 *   2. Su nivel 5 usaba `/^\d{9,10,11}$/`. Ese cuantificador **no es valido** en
 *      PCRE, asi que la rama nunca se cumplia: `get_parent_id_by_code` era
 *      incapaz de encontrar el padre de un arancel de nivel 5 — el 70% de la
 *      tabla. El alta de un arancel de nivel 5 quedaba sin padre y desaparecia
 *      del arbol.
 *
 * Ademas armaba candidatos de padre sin puntos (`'0101'` para el nivel 2, cuando
 * lo almacenado es `'01.01'`), asi que aun con la expresion corregida no habria
 * encontrado nada.
 *
 * Este archivo es la UNICA fuente de verdad del calculo. Las reglas de abajo se
 * verificaron contra los 11,306 aranceles del volcado: 11,048 de las 11,207
 * relaciones padre-hijo se deducen exactamente del codigo del hijo (las 158
 * restantes son un artefacto heredado descrito en docs/00-analisis-origen.md).
 */

/**
 * Cuantos digitos tiene el codigo de cada nivel, y por donde se parte al
 * formatearlo. Verificado contra el volcado:
 *
 *   nivel 1  Capitulo     2 digitos      `01`                (99 filas)
 *   nivel 2  Partida      3 o 4          `01.01`             (1,022)
 *   nivel 3  Subpartida   5 o 6          `0101.2`, `0101.21` (1,949)
 *   nivel 4  Arancel      7 u 8          `0101.21.00`        (299)
 *   nivel 5  Arancel      9 a 11         `0101.21.00.000`    (7,936)
 *
 * Los rangos con dos longitudes no son un descuido del origen: hay codigos con
 * el ultimo tramo de un solo digito (`0101.2`) y se conservan tal cual.
 */
const RANGOS: readonly { nivel: TariffLevel; min: number; max: number }[] = [
  { nivel: TariffLevel.Capitulo, min: 1, max: 2 },
  { nivel: TariffLevel.Partida, min: 3, max: 4 },
  { nivel: TariffLevel.Subpartida, min: 5, max: 6 },
  { nivel: TariffLevel.Arancel, min: 7, max: 8 },
  { nivel: TariffLevel.ArancelNacional, min: 9, max: 11 },
];

/** Digitos que ocupa el codigo COMPLETO de cada nivel; base de la truncacion. */
const DIGITOS_COMPLETOS: Readonly<Record<TariffLevel, number>> = {
  [TariffLevel.Capitulo]: 2,
  [TariffLevel.Partida]: 4,
  [TariffLevel.Subpartida]: 6,
  [TariffLevel.Arancel]: 8,
  [TariffLevel.ArancelNacional]: 11,
};

/**
 * Los cinco niveles en orden ascendente. Existe para poder recorrerlos sin hacer
 * aritmetica sobre el enum: `nivel - 1` produce un `number`, y un `number` no
 * indexa un `Record<TariffLevel, ...>` sin una asercion que el linter borra.
 */
const NIVELES_ASCENDENTES: readonly TariffLevel[] = [
  TariffLevel.Capitulo,
  TariffLevel.Partida,
  TariffLevel.Subpartida,
  TariffLevel.Arancel,
  TariffLevel.ArancelNacional,
];

/** Posiciones donde se inserta un punto, por nivel. */
const CORTES: Readonly<Record<TariffLevel, readonly number[]>> = {
  [TariffLevel.Capitulo]: [],
  [TariffLevel.Partida]: [2],
  [TariffLevel.Subpartida]: [4],
  [TariffLevel.Arancel]: [4, 6],
  [TariffLevel.ArancelNacional]: [4, 6, 8],
};

/** Quita los puntos: todo el calculo trabaja sobre digitos. */
export function soloDigitos(code: string): string {
  return code.replace(/\./g, '');
}

/**
 * Nivel al que pertenece un codigo, o `null` si no corresponde a ninguno.
 *
 * Devuelve `null` en vez de lanzar o adivinar: quien llama decide si eso es un
 * 400 de validacion (alta manual) o una fila que se salta (importacion de un
 * archivo con miles de renglones).
 */
export function identificarNivel(code: string): TariffLevel | null {
  const digitos = soloDigitos(code.trim());
  if (!/^\d+$/.test(digitos)) return null;

  const rango = RANGOS.find((r) => digitos.length >= r.min && digitos.length <= r.max);
  return rango?.nivel ?? null;
}

/**
 * Formatea un codigo con los puntos que le corresponden a su nivel.
 *
 * Acepta el codigo con o sin puntos: normaliza primero. Asi el alta funciona
 * tanto si el usuario escribe `01012100000` como `0101.21.00.000`, que es como
 * lo copia de un documento.
 */
export function formatearCodigo(code: string, nivel: TariffLevel): string {
  const digitos = soloDigitos(code.trim());
  const cortes = CORTES[nivel];

  let resultado = '';
  let anterior = 0;
  for (const corte of cortes) {
    if (corte >= digitos.length) break;
    resultado += `${digitos.slice(anterior, corte)}.`;
    anterior = corte;
  }
  resultado += digitos.slice(anterior);
  return resultado;
}

/**
 * Normaliza un codigo escrito por una persona: devuelve el codigo formateado y
 * su nivel, o `null` si no es un codigo valido.
 *
 * Es la puerta de entrada que usan el alta y la importacion, para que no haya dos
 * lugares llamando a `identificarNivel` + `formatearCodigo` en distinto orden.
 */
export function normalizarCodigo(code: string): { code: string; level: TariffLevel } | null {
  const nivel = identificarNivel(code);
  if (nivel === null) return null;
  return { code: formatearCodigo(code, nivel), level: nivel };
}

/**
 * Codigos de los ancestros de un codigo, **del mas cercano al mas lejano**.
 *
 * El orden es lo que importa: el arbol del arancel NO es completo — hay
 * aranceles de nivel 5 cuyo nivel 4 no existe como fila. Por eso el padre se
 * busca probando candidatos en orden y quedandose con el primero que exista, y
 * por eso en el volcado hay relaciones n1 -> n5 (209 casos) y n2 -> n5 (4,745):
 * no son datos corruptos, son niveles intermedios que nunca se capturaron.
 *
 * Un `Set` de por medio elimina duplicados: un codigo de nivel 2 de 3 digitos
 * (`01.1`) produce el mismo candidato de nivel 1 una sola vez.
 */
export function codigosAncestros(code: string, nivel: TariffLevel): string[] {
  const digitos = soloDigitos(code.trim());
  const candidatos = new Set<string>();

  // Se recorre una lista explicita de niveles y NO `for (let n = nivel - 1; ...)`.
  // El bucle aritmetico obliga a `n as TariffLevel` para poder indexar
  // DIGITOS_COMPLETOS, y `eslint --fix` BORRA esa asercion
  // (`no-unnecessary-type-assertion`) dejando el codigo sin compilar. Como el
  // hook PostToolUse corre `--fix` en cada guardado, el propio tooling del repo
  // reintroduciria el defecto. Con la lista, no hay asercion que borrar.
  for (const nivelAncestro of NIVELES_ASCENDENTES) {
    // Solo ancestros: el propio nivel y los mas profundos no cuentan.
    if (nivelAncestro >= nivel) break;
    const largo = DIGITOS_COMPLETOS[nivelAncestro];
    if (digitos.length <= largo) continue;
    candidatos.add(formatearCodigo(digitos.slice(0, largo), nivelAncestro));
  }

  // Del mas cercano al mas lejano: la lista se recorrio de 1 a 5, asi que el
  // orden se invierte al final. El orden es el contrato de esta funcion.
  return [...candidatos].reverse();
}

/**
 * Trunca un codigo hasta el nivel indicado y lo formatea.
 *
 * Porta `getCodeUpToLevel`. Lo usa la importacion para agrupar por nivel 4:
 * `0101.21.00.000` -> `0101.21.00`, que es la llave con la que un renglon del
 * archivo se casa con el arancel al que pertenece.
 */
export function codigoHastaNivel(code: string, nivel: TariffLevel): string {
  const digitos = soloDigitos(code.trim());
  const largo = DIGITOS_COMPLETOS[nivel];
  return formatearCodigo(digitos.slice(0, largo), nivel);
}

/**
 * Prefijo con el que se buscan los DESCENDIENTES de un codigo.
 *
 * El origen lo armaba en linea dentro de `TariffsController::add`, con una cadena
 * de `if` por nivel que repetia cuatro veces `$formattedCode . '.'`, y en el
 * nivel 1 usaba el codigo SIN punto (`'34'` para encontrar `'3401'`) — lo que
 * tambien casaba con `'34.01'` y con cualquier otro codigo que empezara con 34.
 *
 * Aqui es un solo lugar: los descendientes de `01` son los que empiezan con
 * `01.` o con `0101` — es decir, la comparacion la hace quien consulta sobre los
 * DIGITOS, no sobre el texto con puntos. Devolver los digitos evita el problema
 * de raiz.
 */
export function prefijoDescendientes(code: string): string {
  return soloDigitos(code.trim());
}
