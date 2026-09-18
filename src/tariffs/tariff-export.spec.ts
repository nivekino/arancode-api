import { NotFoundException } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import type { DataSource } from 'typeorm';
import type { ExportarArancelesDto } from './dto/tariff.dto';
import {
  TAMANO_PAGINA_EXPORTACION,
  TariffExportService,
  type AlcanceExportacion,
} from './tariff-export.service';
import type { TariffImportService } from './tariff-import.service';
import type { TariffSynonymCleanupService } from './tariff-synonym-cleanup.service';
import { TariffsController } from './tariffs.controller';
import type { TariffsService } from './tariffs.service';

/**
 * Bateria de la feature #6 `exportacion_a_excel` (T1-T19 del diseño
 * `progress/design_exportacion_a_excel.md` §5).
 *
 * Tres decisiones de este archivo, todas del diseño y ninguna de estilo:
 *
 *  1. **El archivo se genera de verdad y se relee con la API del importador.**
 *     No se comparan cadenas de XML ni se mockea `exceljs`: la mitad del valor de
 *     esta feature esta en que el .xlsx producido sea el mismo que el importador
 *     sabe leer. Un mock del escritor probaria que el codigo llama a un mock.
 *  2. **El `DataSource` se simula con un mini-motor**, no con un `mockResolvedValue`
 *     plano: aplica de verdad el keyset (`code > :ultimo`), el filtro de rama sobre
 *     DIGITOS y el `LIMIT`. Es lo que permite afirmar sobre la PAGINACION (T11-T14)
 *     y no solo sobre el contenido.
 *  3. **Los fixtures se declaran con `satisfies` y no con anotacion de tipo**
 *     (acoplamiento #14 de `.claude/agents/planner.md`): con la anotacion,
 *     `no-misused-spread` marca cada `{ ...fila }` y el hook `PostToolUse`, que
 *     corre `eslint --fix` en cada guardado, deja el archivo sin compilar.
 *
 * Contrato de consultas que esta bateria fija (lo ejecuta `escribir`):
 *  - Pagina de aranceles: SQL con `code > $1` y parametros
 *    `[ultimoCodigo, prefijoLike | null, limite]`.
 *  - Sinonimos de la pagina: SQL sobre `synonyms` y parametros `[idsDeLaPagina]`.
 *  - Resolucion de la rama (`prepararAlcance`): SQL por `id` y parametros `[rootId]`.
 */

// =========================================================================
// Fila cruda, tal como la devuelve el driver `pg`
// =========================================================================

/**
 * Fila de `tariffs` de una pagina de la exportacion.
 *
 * `dai` es STRING y no `number`: la columna es `numeric` y el driver la entrega
 * como cadena (acoplamiento #12). Que el fixture lo declare asi es parte de la
 * prueba: el servicio tiene que convertirla UNA sola vez, al escribir la celda.
 */
interface FilaArancelCruda {
  id: string;
  code: string;
  description: string;
  dai: string | null;
  external_reference: string | null;
  level: number;
  is_active: boolean;
  parent_code: string | null;
}

interface FilaSinonimoCruda {
  id: string;
  tariff_id: string;
  description: string;
  is_active: boolean;
}

/** Una consulta que el servicio le pidio al DataSource, con sus parametros. */
interface ConsultaEjecutada {
  sql: string;
  parametros: unknown[];
}

type LoggerMock = jest.Mocked<Pick<LoggerService, 'error' | 'log'>>;
type ExportadorMock = jest.Mocked<Pick<TariffExportService, 'prepararAlcance' | 'escribir'>>;

/**
 * Sustituye una dependencia de NestJS con el doble de prueba de este archivo.
 *
 * La conversion vive en UNA funcion generica a proposito. Un
 * `doble as unknown as Dependencia` escrito en linea es exactamente lo que
 * `no-unnecessary-type-assertion` marca —y `eslint --fix` BORRA— mientras el tipo
 * de destino todavia no existe, que es toda la fase RED; el hook `PostToolUse`
 * corre `--fix` en cada guardado, asi que el propio tooling dejaria el archivo
 * sin compilar en cuanto `TariffExportService` apareciera. Con el generico no hay
 * asercion que quitar. Acoplamiento #14 de `.claude/agents/planner.md`.
 */
function comoDependencia<T>(doble: Partial<Record<keyof T, unknown>>): T {
  return doble as unknown as T;
}

/** Texto con el que se marcan las filas de una pagina ya entregada (T12). */
const TEXTO_REUSADO = 'FILA REUSADA DESPUES DE ESCRIBIRSE';

/** Descripcion que jamas debe terminar en el log de Winston (T19). */
const TEXTO_SENSIBLE = 'Descripcion de negocio que no debe aparecer en el log';

// =========================================================================
// Fixtures
// =========================================================================

const ARANCELES = [
  {
    id: '1',
    code: '09',
    description: 'Cafe, te, yerba mate y especias',
    dai: null,
    external_reference: null,
    level: 1,
    is_active: true,
    parent_code: null,
  },
  {
    id: '2',
    code: '09.01',
    description: 'Cafe, incluso tostado o descafeinado',
    dai: '0.00',
    external_reference: null,
    level: 2,
    is_active: true,
    parent_code: '09',
  },
  {
    id: '3',
    code: '0901.21.00.000',
    description: 'Cafe sin descafeinar',
    dai: '5.50',
    external_reference: 'REF-0901',
    level: 5,
    is_active: true,
    parent_code: '09.01',
  },
  {
    id: '4',
    code: '34.01',
    description: 'Jabon',
    dai: '10.00',
    external_reference: null,
    level: 2,
    is_active: true,
    parent_code: null,
  },
  {
    id: '5',
    code: '3401.10.00',
    description: 'Jabon de tocador',
    dai: null,
    external_reference: null,
    level: 4,
    is_active: true,
    parent_code: '34.01',
  },
  {
    id: '6',
    code: '34.02',
    description: 'Agentes de superficie organicos',
    dai: '7.00',
    external_reference: null,
    level: 2,
    is_active: false,
    parent_code: null,
  },
] satisfies FilaArancelCruda[];

const SINONIMOS = [
  { id: '10', tariff_id: '3', description: 'Cafe molido sin descafeinar', is_active: true },
  { id: '11', tariff_id: '3', description: 'Cafe tostado en grano', is_active: true },
  { id: '12', tariff_id: '5', description: 'Jabon de baño', is_active: true },
] satisfies FilaSinonimoCruda[];

const ALCANCE_COMPLETO = {
  prefijoDigitos: null,
  kind: 'both',
  nombreArchivo: 'arancode-completo-2026-09-10.xlsx',
} satisfies AlcanceExportacion;

/** Aranceles sinteticos suficientes para forzar varias paginas del keyset. */
function arancelesDePrueba(cantidad: number, descripcion?: string): FilaArancelCruda[] {
  return Array.from({ length: cantidad }, (_, indice) => ({
    id: String(indice + 1),
    code: String(indice + 1).padStart(8, '0'),
    description: descripcion ?? `Arancel numero ${String(indice + 1)}`,
    dai: null,
    external_reference: null,
    level: 5,
    is_active: true,
    parent_code: null,
  }));
}

// =========================================================================
// DataSource simulado: mini-motor de keyset, rama y limite
// =========================================================================

function porCodigo(a: { code: string }, b: { code: string }): number {
  if (a.code === b.code) return 0;
  return a.code > b.code ? 1 : -1;
}

/**
 * Aplica el patron de rama SOBRE LOS DIGITOS, que es lo que hace la base con
 * `replace(code, '.', '') LIKE :prefijo`.
 *
 * Sobre el texto con puntos, el prefijo de `34.01` NO casa con `3401.10.00`, que
 * es justo su descendiente: la rama saldria vacia y nadie veria un error.
 */
function coincidePrefijo(code: string, patron: string): boolean {
  return code.replace(/\./g, '').startsWith(patron.replace(/%$/, ''));
}

interface OpcionesEntorno {
  /** Numero de pagina de aranceles (1-based) en la que la consulta revienta. */
  fallaEnLaPagina?: number;
  /** Marca las filas ya entregadas al pedir la siguiente pagina (T12). */
  marcarPaginasEntregadas?: boolean;
}

function crearEntorno(
  aranceles: FilaArancelCruda[],
  sinonimos: FilaSinonimoCruda[] = [],
  opciones: OpcionesEntorno = {},
) {
  const consultas: ConsultaEjecutada[] = [];
  const entregadas: FilaArancelCruda[][] = [];
  let paginas = 0;

  const query = jest.fn<Promise<unknown[]>, [string, unknown[]?]>(
    (sql: string, parametros: unknown[] = []) => {
      consultas.push({ sql, parametros });

      if (/synonyms/i.test(sql)) {
        const ids = Array.isArray(parametros[0]) ? (parametros[0] as string[]) : [];
        return Promise.resolve(
          sinonimos
            .filter((s) => ids.includes(s.tariff_id))
            .map((s) => ({ ...s }))
            .sort((a, b) => (a.description > b.description ? 1 : -1)),
        );
      }

      if (/code\s*>/i.test(sql)) {
        paginas++;
        if (opciones.fallaEnLaPagina === paginas) {
          return Promise.reject(new Error('la conexion se perdio a media escritura'));
        }
        if (opciones.marcarPaginasEntregadas) {
          for (const pagina of entregadas) {
            for (const fila of pagina) fila.description = TEXTO_REUSADO;
          }
        }
        const desde = typeof parametros[0] === 'string' ? parametros[0] : '';
        const prefijo = typeof parametros[1] === 'string' ? parametros[1] : null;
        const limite = typeof parametros[2] === 'number' ? parametros[2] : aranceles.length;
        const pagina = aranceles
          .filter((t) => t.code > desde)
          .filter((t) => prefijo === null || coincidePrefijo(t.code, prefijo))
          .map((t) => ({ ...t }))
          .sort(porCodigo)
          .slice(0, limite);
        entregadas.push(pagina);
        return Promise.resolve(pagina);
      }

      // Resolucion de la rama: del `rootId` al `code` con el que se filtra.
      const rootId = typeof parametros[0] === 'string' ? parametros[0] : '';
      const raiz = aranceles.find((t) => t.id === rootId);
      return Promise.resolve(raiz === undefined ? [] : [{ code: raiz.code }]);
    },
  );

  const logger: LoggerMock = { error: jest.fn(), log: jest.fn() };
  const servicio = new TariffExportService(
    comoDependencia<DataSource>({ query }),
    comoDependencia<LoggerService>(logger),
  );

  return { servicio, consultas, logger };
}

const esPaginaDeAranceles = (c: ConsultaEjecutada): boolean =>
  /code\s*>/i.test(c.sql) && !/synonyms/i.test(c.sql);
const esConsultaDeSinonimos = (c: ConsultaEjecutada): boolean => /synonyms/i.test(c.sql);

// =========================================================================
// Destino de la escritura y lectura del libro producido
// =========================================================================

function crearDestino() {
  const destino = new PassThrough();
  const trozos: Buffer[] = [];
  destino.on('data', (trozo: Buffer) => {
    trozos.push(Buffer.from(trozo));
  });
  // T18 destruye la respuesta a proposito: sin este oyente el 'error' del stream
  // tumbaria el proceso de Jest en vez de fallar la prueba.
  destino.on('error', () => undefined);
  const fin = new Promise<void>((resolver) => {
    destino.on('end', () => {
      resolver();
    });
    destino.on('close', () => {
      resolver();
    });
  });
  return { destino, contenido: () => Buffer.concat(trozos), fin };
}

/**
 * Vista del Buffer de Node como ArrayBuffer, sin copiar los bytes.
 *
 * El mismo recorte que hace `TariffImportService`: un Buffer de Node puede ser
 * una VENTANA sobre un ArrayBuffer compartido, y pasar `buffer.buffer` a secas
 * entregaria el pool entero.
 */
function aArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

/** Escribe el libro en memoria y lo vuelve a leer con la API del importador. */
async function libroExportado(
  servicio: TariffExportService,
  alcance: AlcanceExportacion,
): Promise<ExcelJS.Workbook> {
  const { destino, contenido, fin } = crearDestino();
  await servicio.escribir(alcance, destino);
  await fin;
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(aArrayBuffer(contenido()));
  return libro;
}

function hojaDe(libro: ExcelJS.Workbook, nombre: string): ExcelJS.Worksheet {
  const hoja = libro.getWorksheet(nombre);
  if (hoja === undefined) {
    throw new Error(`El libro exportado no trae la hoja ${nombre}`);
  }
  return hoja;
}

/** Encabezados reales de la fila 1, leidos del libro y no de una constante. */
function encabezados(hoja: ExcelJS.Worksheet): string[] {
  const valores: string[] = [];
  hoja.getRow(1).eachCell((celda) => {
    valores.push(typeof celda.value === 'string' ? celda.value : '');
  });
  return valores;
}

type ValorDeCelda = string | number | boolean | null;

/** Valores de una columna, de la fila 2 en adelante. `null` = celda vacia. */
function valoresDe(hoja: ExcelJS.Worksheet, indice: number): ValorDeCelda[] {
  const salida: ValorDeCelda[] = [];
  for (let n = 2; n <= hoja.rowCount; n++) {
    const valor = hoja.getRow(n).getCell(indice).value;
    salida.push(
      typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean'
        ? valor
        : null,
    );
  }
  return salida;
}

/** Fila (1-based) en la que aparece un codigo en la columna A. */
function filaDelCodigo(hoja: ExcelJS.Worksheet, code: string): number {
  return valoresDe(hoja, 1).indexOf(code) + 2;
}

// =========================================================================
// Controlador: respuesta simulada
// =========================================================================

function crearRespuesta() {
  const cabeceras = new Map<string, string>();
  const setHeader = jest.fn((nombre: string, valor: string) => {
    cabeceras.set(nombre.toLowerCase(), valor);
  });
  return { res: comoDependencia<Response>({ setHeader }), cabeceras, setHeader };
}

function crearControlador() {
  const exportador: ExportadorMock = { prepararAlcance: jest.fn(), escribir: jest.fn() };
  const controlador = new TariffsController(
    comoDependencia<TariffsService>({}),
    comoDependencia<TariffImportService>({}),
    comoDependencia<TariffExportService>(exportador),
    comoDependencia<TariffSynonymCleanupService>({}),
  );
  return { controlador, exportador };
}

const consultaDeExportacion = (dto: ExportarArancelesDto): ExportarArancelesDto => dto;

// =========================================================================
// T1-T5 · Alcance y contenido del libro
// =========================================================================

describe('TariffExportService - alcance y contenido', () => {
  it('exporta el arbol completo cuando la consulta no indica rama', async () => {
    const { servicio, consultas } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const libro = await libroExportado(servicio, alcance);

    expect(valoresDe(hojaDe(libro, 'Aranceles'), 1)).toEqual(
      expect.arrayContaining(ARANCELES.map((t) => t.code)),
    );
    expect(consultas.find(esPaginaDeAranceles)?.parametros[1]).toBeNull();
  });

  /**
   * El prefijo de la rama se compara sobre DIGITOS. Con el texto con puntos,
   * `'34.01'` no casa con `'3401.10.00'` — su propio descendiente — y la rama sale
   * incompleta sin que nada falle.
   */
  it('exporta solo la rama pedida, comparando sobre los digitos del codigo', async () => {
    const { servicio, consultas } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(
      consultaDeExportacion({ rootId: '4', kind: 'both' }),
    );
    const libro = await libroExportado(servicio, alcance);

    expect(valoresDe(hojaDe(libro, 'Aranceles'), 1)).toEqual(['34.01', '3401.10.00']);
    expect(consultas.find(esPaginaDeAranceles)?.parametros[1]).toBe('3401%');
  });

  it('responde 404 si la rama pedida no existe, antes de escribir un solo byte', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    await expect(
      servicio.prepararAlcance(consultaDeExportacion({ rootId: '999999', kind: 'both' })),
    ).rejects.toThrow(NotFoundException);
  });

  it('el libro trae la hoja Aranceles y la hoja Sinonimos, en ese orden', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const libro = await libroExportado(servicio, alcance);

    expect(libro.worksheets.map((h) => h.name)).toEqual(['Aranceles', 'Sinonimos']);
  });

  /**
   * Sin el codigo del arancel dueño, la hoja de sinonimos es una lista de
   * terminos sueltos: el importador no tiene con que casarlos y los rechaza
   * todos.
   */
  it('la hoja Sinonimos trae el codigo del arancel dueño de cada sinonimo', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const hoja = hojaDe(await libroExportado(servicio, alcance), 'Sinonimos');
    const fila = valoresDe(hoja, 2).indexOf('Cafe molido sin descafeinar') + 2;

    expect(hoja.getRow(fila).getCell(1).value).toBe('0901.21.00.000');
    expect(hoja.getRow(fila).getCell(3).value).toBe('Cafe sin descafeinar');
  });
});

// =========================================================================
// T6-T10 · El archivo es reimportable
// =========================================================================

describe('TariffExportService - el archivo que el importador sabe leer', () => {
  it('la hoja Aranceles lleva los encabezados code, description y dai que el importador reconoce', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const libro = await libroExportado(servicio, alcance);

    expect(encabezados(hojaDe(libro, 'Aranceles')).slice(0, 3)).toEqual([
      'code',
      'description',
      'dai',
    ]);
  });

  /**
   * `mapearColumnas` casa por igualdad exacta del encabezado normalizado y se
   * queda con el PRIMERO que aparece: `arancel` y `partida` son alias de `code`.
   * Una columna informativa llamada `Arancel` haria que el importador leyera el
   * nivel como si fuera el codigo.
   */
  it('ninguna columna se llama arancel ni partida, que son alias del codigo', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const libro = await libroExportado(servicio, alcance);
    const todos = [
      ...encabezados(hojaDe(libro, 'Aranceles')),
      ...encabezados(hojaDe(libro, 'Sinonimos')),
    ].map((e) => e.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());

    expect(todos).toEqual(expect.not.arrayContaining(['arancel', 'partida', 'nombre', 'termino']));
  });

  /**
   * "Sin DAI" y "DAI de 0%" son cosas distintas en el negocio. Escribir `0` donde
   * no hay dato convierte a todo el catalogo sin arancel en catalogo con arancel
   * cero al reimportarlo, y ningun paso falla.
   */
  it('un DAI ausente sale como celda vacia y no como cero', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const hoja = hojaDe(await libroExportado(servicio, alcance), 'Aranceles');

    expect(hoja.getRow(filaDelCodigo(hoja, '09')).getCell(3).value).toBeNull();
    expect(hoja.getRow(filaDelCodigo(hoja, '09.01')).getCell(3).value).toBe(0);
  });

  /**
   * `id` y `parentId` son bigint de ESTA base y no significan nada en otra
   * instalacion; `created_by` es el id de una persona en un archivo que sale del
   * edificio.
   */
  it('no exporta id, parentId ni created_by', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const libro = await libroExportado(servicio, alcance);
    const todos = [
      ...encabezados(hojaDe(libro, 'Aranceles')),
      ...encabezados(hojaDe(libro, 'Sinonimos')),
    ].map((e) => e.toLowerCase());

    expect(todos).toEqual(
      expect.not.arrayContaining(['id', 'parentid', 'parent_id', 'createdby', 'created_by']),
    );
  });

  it('el archivo generado se relee con la misma API que usa el importador', async () => {
    const { servicio } = crearEntorno([...ARANCELES], [...SINONIMOS]);
    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    const { destino, contenido, fin } = crearDestino();

    await servicio.escribir(alcance, destino);
    await fin;
    const releido = new ExcelJS.Workbook();
    await releido.xlsx.load(aArrayBuffer(contenido()));

    expect(hojaDe(releido, 'Aranceles').rowCount).toBe(ARANCELES.length + 1);
    expect(hojaDe(releido, 'Sinonimos').rowCount).toBe(SINONIMOS.length + 1);
  });
});

// =========================================================================
// T11-T14 · Memoria acotada
// =========================================================================

describe('TariffExportService - memoria acotada', () => {
  /**
   * Con `OFFSET 10000` PostgreSQL vuelve a recorrer y descartar las 10,000 filas
   * anteriores en CADA pagina: el costo del export crece con el cuadrado del
   * catalogo. El keyset entra por el indice de `uq_tariffs_code`.
   */
  it('pide los aranceles por paginas con keyset sobre el codigo, no con offset', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2);
    const { servicio, consultas } = crearEntorno(filas, []);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'tariffs' }));
    await libroExportado(servicio, alcance);
    const paginas = consultas.filter(esPaginaDeAranceles);

    expect(paginas[1]?.parametros[0]).toBe(filas[TAMANO_PAGINA_EXPORTACION - 1]?.code);
    expect(paginas.map((p) => p.sql).join(' ')).not.toMatch(/offset/i);
  });

  /**
   * La prueba de que el "streaming" no es un buffer con otro nombre: al pedir la
   * pagina siguiente, las filas de la anterior se MARCAN. Si el servicio las
   * hubiera guardado para escribirlas al final, el archivo saldria con el texto
   * de la marca en vez de la descripcion.
   */
  it('escribe y descarta cada pagina: nunca acumula mas de una en memoria', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2);
    const { servicio } = crearEntorno(filas, [], { marcarPaginasEntregadas: true });

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'tariffs' }));
    const hoja = hojaDe(await libroExportado(servicio, alcance), 'Aranceles');

    expect(valoresDe(hoja, 2)).not.toContain(TEXTO_REUSADO);
    expect(hoja.getRow(2).getCell(2).value).toBe(filas[0]?.description);
  });

  /**
   * Espejo de `TariffsService.conSinonimos`: UNA consulta con `IN` por pagina.
   * La variante N+1 son 11,306 consultas; el LEFT JOIN multiplica cada arancel
   * por su numero de sinonimos y obliga a reagrupar en memoria.
   */
  it('trae los sinonimos de cada pagina en UNA consulta, no una por arancel', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2);
    const sinonimos = [
      { id: '90', tariff_id: '1', description: 'Termino uno', is_active: true },
      { id: '91', tariff_id: '2', description: 'Termino dos', is_active: true },
    ] satisfies FilaSinonimoCruda[];
    const { servicio, consultas } = crearEntorno(filas, sinonimos);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    await libroExportado(servicio, alcance);

    expect(consultas.filter(esConsultaDeSinonimos)).toHaveLength(2);
  });

  /**
   * Intercalar filas de las dos hojas PARECE funcionar —el archivo sale valido—
   * porque cada `WorksheetWriter` acumula su entrada del zip: es decir, vuelve a
   * meter todo en memoria. La serie es la garantia; lo otro es la casualidad.
   * Se observa en las consultas: el recorrido completo de aranceles de la hoja 1
   * termina ANTES de la primera consulta de sinonimos.
   */
  it('cierra la hoja Aranceles antes de abrir la de Sinonimos', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2);
    const sinonimos = [
      { id: '90', tariff_id: '1', description: 'Termino uno', is_active: true },
    ] satisfies FilaSinonimoCruda[];
    const { servicio, consultas } = crearEntorno(filas, sinonimos);

    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'both' }));
    await libroExportado(servicio, alcance);
    const primerSinonimo = consultas.findIndex(esConsultaDeSinonimos);

    expect(consultas.slice(0, primerSinonimo).filter(esPaginaDeAranceles)).toHaveLength(2);
    expect(primerSinonimo).toBeGreaterThan(0);
  });
});

// =========================================================================
// T15-T17 · El contrato binario del endpoint
// =========================================================================

describe('TariffsController.exportar - contrato binario', () => {
  /**
   * `ResponseInterceptor` envuelve TODA respuesta exitosa en
   * `{ statusCode, message, resource, isError }`. Con `@Res()` sin `passthrough`,
   * NestJS marca la respuesta como ya atendida y el envoltorio nunca llega al
   * socket. La señal observable es que el handler devuelve `undefined`.
   */
  it('escribe en la respuesta y no devuelve cuerpo, para que el ResponseInterceptor no lo envuelva', async () => {
    const { controlador, exportador } = crearControlador();
    const { res } = crearRespuesta();
    exportador.prepararAlcance.mockResolvedValue(ALCANCE_COMPLETO);
    exportador.escribir.mockResolvedValue(undefined);

    await expect(
      controlador.exportar(consultaDeExportacion({ kind: 'both' }), res),
    ).resolves.toBeUndefined();
    expect(exportador.escribir).toHaveBeenCalledWith(ALCANCE_COMPLETO, res);
  });

  /**
   * Un acento en `Content-Disposition` obliga al `filename*=UTF-8''...` de RFC
   * 5987 y cada cliente lo trata distinto: el nombre de archivo es ASCII a
   * proposito.
   */
  it('declara el Content-Type de xlsx y un Content-Disposition de descarga sin acentos', async () => {
    const { controlador, exportador } = crearControlador();
    const { res, cabeceras } = crearRespuesta();
    exportador.prepararAlcance.mockResolvedValue(ALCANCE_COMPLETO);
    exportador.escribir.mockResolvedValue(undefined);

    await controlador.exportar(consultaDeExportacion({ kind: 'both' }), res);

    expect(cabeceras.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(cabeceras.get('content-disposition')).toBe(
      `attachment; filename="${ALCANCE_COMPLETO.nombreArchivo}"`,
    );
    expect(cabeceras.get('content-disposition')).toMatch(/^[\x20-\x7e]+$/);
  });

  /**
   * Sin `Content-Length` la respuesta queda en *chunked*, y un corte a media
   * escritura llega al cliente como transferencia INCOMPLETA. Con la longitud
   * declarada, el navegador puede guardar un zip truncado que dice HTTP 200.
   */
  it('no fija Content-Length, para que un corte a media escritura se vea truncado', async () => {
    const { controlador, exportador } = crearControlador();
    const { res, cabeceras } = crearRespuesta();
    exportador.prepararAlcance.mockResolvedValue(ALCANCE_COMPLETO);
    exportador.escribir.mockResolvedValue(undefined);

    await controlador.exportar(consultaDeExportacion({ kind: 'both' }), res);

    expect([...cabeceras.keys()]).not.toContain('content-length');
  });
});

// =========================================================================
// T18-T19 · El error despues del primer byte
// =========================================================================

describe('TariffExportService - fallo a media escritura', () => {
  /**
   * Despues del primer byte el formato de error del repo ya no existe. Un
   * archivo roto tiene que VERSE roto: se aborta la respuesta y no se cierra un
   * zip incompleto que Excel abre con menos filas.
   */
  it('un fallo a media escritura aborta la respuesta en vez de cerrar un archivo incompleto', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2);
    const { servicio } = crearEntorno(filas, [], { fallaEnLaPagina: 2 });
    const { destino } = crearDestino();
    const destruir = jest.spyOn(destino, 'destroy');
    const terminar = jest.spyOn(destino, 'end');
    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'tariffs' }));

    await expect(servicio.escribir(alcance, destino)).resolves.toBeUndefined();

    expect(destruir).toHaveBeenCalledWith(expect.any(Error));
    expect(terminar).not.toHaveBeenCalled();
  });

  /**
   * Winston escribe a archivo ROTADO: lo que se loguea queda en disco
   * (acoplamiento #19). En el catch van el alcance y el mensaje del error, jamas
   * las filas ni las descripciones del catalogo.
   */
  it('un fallo a media escritura se registra sin volcar filas al log', async () => {
    const filas = arancelesDePrueba(TAMANO_PAGINA_EXPORTACION + 2, TEXTO_SENSIBLE);
    const { servicio, logger } = crearEntorno(filas, [], { fallaEnLaPagina: 2 });
    const { destino } = crearDestino();
    const alcance = await servicio.prepararAlcance(consultaDeExportacion({ kind: 'tariffs' }));

    await servicio.escribir(alcance, destino);

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('exportacion'));
    expect(logger.error).not.toHaveBeenCalledWith(expect.stringContaining(TEXTO_SENSIBLE));
  });
});
