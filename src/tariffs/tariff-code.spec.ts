import { TariffLevel } from './enums/tariff-level.enum';
import {
  codigoHastaNivel,
  codigosAncestros,
  formatearCodigo,
  identificarNivel,
  normalizarCodigo,
  prefijoDescendientes,
  soloDigitos,
} from './tariff-code';

/**
 * Pruebas de las reglas del codigo arancelario.
 *
 * Los casos no son inventados: salen de los 11,306 aranceles del volcado de
 * AranCode. La distribucion real de formatos por nivel esta en el comentario de
 * cabecera de tariff-code.ts, y cada bloque de abajo cubre una forma que existe
 * en los datos — incluidas las de un solo digito en el ultimo tramo, que a
 * primera vista parecen datos malos y no lo son.
 */
describe('identificarNivel', () => {
  it('clasifica un codigo de 2 digitos como capitulo', () => {
    expect(identificarNivel('01')).toBe(TariffLevel.Capitulo);
  });

  it('clasifica un codigo de 4 digitos como partida', () => {
    expect(identificarNivel('0101')).toBe(TariffLevel.Partida);
  });

  it('clasifica un codigo de 6 digitos como subpartida', () => {
    expect(identificarNivel('010121')).toBe(TariffLevel.Subpartida);
  });

  it('clasifica un codigo de 8 digitos como arancel', () => {
    expect(identificarNivel('01012100')).toBe(TariffLevel.Arancel);
  });

  it('clasifica un codigo de 11 digitos como arancel nacional', () => {
    expect(identificarNivel('01012100000')).toBe(TariffLevel.ArancelNacional);
  });

  it('ignora los puntos al contar los digitos, para aceptar el codigo copiado con formato', () => {
    expect(identificarNivel('0101.21.00.000')).toBe(TariffLevel.ArancelNacional);
  });

  /**
   * Los rangos de dos longitudes existen en los datos: 1,038 subpartidas tienen
   * 5 digitos (`0101.2`) y 274 aranceles tienen 7 (`0101.21.0`). Un rango de
   * longitud fija los habria rechazado a todos.
   */
  it('acepta la longitud impar del ultimo tramo, que si existe en los datos del origen', () => {
    expect(identificarNivel('01012')).toBe(TariffLevel.Subpartida);
  });

  /**
   * El nivel 5 del origen usaba `/^\d{9,10,11}$/`, un cuantificador que PCRE no
   * acepta: la rama nunca se cumplia. Este caso fija que 9 digitos SI son nivel
   * 5, que es lo que ese defecto impedia.
   */
  it('reconoce 9 digitos como nivel 5, que el regex invalido del origen nunca alcanzaba', () => {
    expect(identificarNivel('010121000')).toBe(TariffLevel.ArancelNacional);
  });

  it('devuelve null para un codigo de mas de 11 digitos', () => {
    expect(identificarNivel('012345678901')).toBeNull();
  });

  it('devuelve null para un codigo con letras, en vez de adivinar un nivel', () => {
    expect(identificarNivel('01AB')).toBeNull();
  });

  it('devuelve null para el codigo vacio', () => {
    expect(identificarNivel('')).toBeNull();
  });

  it('devuelve null para el marcador SIN-CODIGO que la migracion pone en las filas sin codigo', () => {
    expect(identificarNivel('SIN-CODIGO-8685')).toBeNull();
  });
});

describe('formatearCodigo', () => {
  it('deja el capitulo sin puntos', () => {
    expect(formatearCodigo('01', TariffLevel.Capitulo)).toBe('01');
  });

  it('parte la partida despues del segundo digito', () => {
    expect(formatearCodigo('0101', TariffLevel.Partida)).toBe('01.01');
  });

  it('parte la subpartida despues del cuarto digito', () => {
    expect(formatearCodigo('010121', TariffLevel.Subpartida)).toBe('0101.21');
  });

  it('parte el arancel en 4-2-2', () => {
    expect(formatearCodigo('01012100', TariffLevel.Arancel)).toBe('0101.21.00');
  });

  it('parte el arancel nacional en 4-2-2-3', () => {
    expect(formatearCodigo('01012100000', TariffLevel.ArancelNacional)).toBe('0101.21.00.000');
  });

  it('no agrega un punto final cuando el ultimo tramo esta vacio', () => {
    // `0101` como subpartida tiene 4 digitos y el corte del nivel 3 esta en el
    // cuarto: sin la comprobacion, el resultado seria '0101.' con punto colgando.
    expect(formatearCodigo('0101', TariffLevel.Subpartida)).toBe('0101');
  });

  it('reformatea un codigo que ya venia con puntos, en vez de duplicarlos', () => {
    expect(formatearCodigo('0101.21.00.000', TariffLevel.ArancelNacional)).toBe('0101.21.00.000');
  });
});

describe('normalizarCodigo', () => {
  it('devuelve el codigo formateado y su nivel a partir del codigo sin puntos', () => {
    expect(normalizarCodigo('01012100000')).toEqual({
      code: '0101.21.00.000',
      level: TariffLevel.ArancelNacional,
    });
  });

  it('recorta los espacios que trae un codigo copiado y pegado', () => {
    expect(normalizarCodigo('  0101  ')).toEqual({ code: '01.01', level: TariffLevel.Partida });
  });

  it('devuelve null cuando el codigo no corresponde a ningun nivel', () => {
    expect(normalizarCodigo('012345678901234')).toBeNull();
  });
});

describe('codigosAncestros', () => {
  /**
   * El orden es el contrato de esta funcion: quien busca el padre se queda con
   * el PRIMER candidato que exista, y el arbol del arancel tiene huecos. Si el
   * orden se invirtiera, un arancel de nivel 5 colgaria de su capitulo teniendo
   * su nivel 4 capturado.
   */
  it('devuelve los ancestros del mas cercano al mas lejano', () => {
    expect(codigosAncestros('0101.21.00.000', TariffLevel.ArancelNacional)).toEqual([
      '0101.21.00',
      '0101.21',
      '01.01',
      '01',
    ]);
  });

  it('formatea cada ancestro con los puntos de SU nivel, no con los del codigo original', () => {
    // El origen armaba el candidato de nivel 2 como '0101' (sin punto), y lo
    // almacenado es '01.01': la comparacion nunca casaba.
    expect(codigosAncestros('01012100', TariffLevel.Arancel)).toEqual(['0101.21', '01.01', '01']);
  });

  it('devuelve una lista vacia para un capitulo, que no tiene ancestros', () => {
    expect(codigosAncestros('01', TariffLevel.Capitulo)).toEqual([]);
  });

  it('devuelve solo el capitulo como ancestro de una partida', () => {
    expect(codigosAncestros('01.01', TariffLevel.Partida)).toEqual(['01']);
  });

  /**
   * Un codigo de nivel 2 con 3 digitos ('011') truncado a 4 digitos daria el
   * mismo codigo: sin el filtro por longitud, se propondria a si mismo como su
   * propio ancestro.
   */
  it('no propone como ancestro un codigo de la misma longitud que el propio', () => {
    expect(codigosAncestros('011', TariffLevel.Partida)).toEqual(['01']);
  });
});

describe('codigoHastaNivel', () => {
  it('trunca un arancel nacional a su nivel 4, que es la llave con la que casa la importacion', () => {
    expect(codigoHastaNivel('0101.21.00.000', TariffLevel.Arancel)).toBe('0101.21.00');
  });

  it('trunca hasta el capitulo', () => {
    expect(codigoHastaNivel('0101.21.00.000', TariffLevel.Capitulo)).toBe('01');
  });

  it('devuelve el codigo completo cuando ya es del nivel pedido', () => {
    expect(codigoHastaNivel('01.01', TariffLevel.Partida)).toBe('01.01');
  });
});

describe('soloDigitos y prefijoDescendientes', () => {
  it('soloDigitos quita los puntos', () => {
    expect(soloDigitos('0101.21.00.000')).toBe('01012100000');
  });

  /**
   * El origen buscaba descendientes con `code LIKE '34%'` sobre el codigo CON
   * puntos: ese patron casa con '34.01' pero tambien con '3401.10.00', que
   * pertenece a otro capitulo. Trabajar sobre digitos elimina la ambiguedad, y
   * esta prueba fija que el prefijo son digitos y no texto con formato.
   */
  it('prefijoDescendientes devuelve digitos, no el codigo con puntos', () => {
    expect(prefijoDescendientes('34.01')).toBe('3401');
  });
});
