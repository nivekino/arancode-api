/**
 * Nivel de un arancel dentro del arbol de la nomenclatura.
 *
 * Es un enum numerico porque la columna `level` es `smallint` y el orden importa:
 * `nivel - 1` es el nivel del ancestro inmediato, y ese calculo lo usa
 * `codigosAncestros`. Un enum de cadenas obligaria a una tabla de conversion solo
 * para poder restar.
 *
 * Los nombres 4 y 5 se llaman distinto a proposito aunque el front del origen
 * mostrara la misma etiqueta ("Arancel") para los dos: son niveles distintos de
 * la nomenclatura y confundirlos es lo que produjo las relaciones nivel 5 ->
 * nivel 5 del volcado (ver docs/00-analisis-origen.md).
 */
export enum TariffLevel {
  /** 2 digitos. `01` — "ANIMALES". */
  Capitulo = 1,
  /** 3 o 4 digitos. `01.01`. */
  Partida = 2,
  /** 5 o 6 digitos. `0101.21`. */
  Subpartida = 3,
  /** 7 u 8 digitos. `0101.21.00`. */
  Arancel = 4,
  /** 9 a 11 digitos. `0101.21.00.000` — el nivel con el que trabaja el usuario. */
  ArancelNacional = 5,
}

/**
 * Etiqueta que ve el usuario. Vivia repetida en el JavaScript del front
 * (`levelText()` en `app/Views/tariffs/index.js`), asi que la API y el front
 * podian discrepar sin que nada fallara. Ahora la API la publica.
 */
export const ETIQUETAS_NIVEL: Readonly<Record<TariffLevel, string>> = {
  [TariffLevel.Capitulo]: 'Capitulo',
  [TariffLevel.Partida]: 'Partida',
  [TariffLevel.Subpartida]: 'Subpartida',
  [TariffLevel.Arancel]: 'Arancel',
  [TariffLevel.ArancelNacional]: 'Arancel',
};
