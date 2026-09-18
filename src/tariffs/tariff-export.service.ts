import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import type { Writable } from 'node:stream';
import { DataSource } from 'typeorm';
import { APP_LOGGER } from '../common/logger/logger.tokens';
import type { ExportarArancelesDto } from './dto/tariff.dto';
import { prefijoDescendientes } from './tariff-code';

/**
 * Filas que se traen de la base en cada ida. Es el unico numero que acota la
 * memoria de la exportacion: lo que vive en el proceso es UNA pagina, no el
 * catalogo.
 */
export const TAMANO_PAGINA_EXPORTACION = 1000;

/** Nombre de las hojas. Una vez elegidos SON contrato: el importador los busca. */
const HOJA_ARANCELES = 'Aranceles';
const HOJA_SINONIMOS = 'Sinonimos';

/**
 * Alcance ya resuelto de una exportacion: que filas entran, que hojas lleva el
 * libro y con que nombre se descarga.
 *
 * Existe como paso propio porque es la FRONTERA entre las dos fases: todo lo que
 * puede fallar (una rama inexistente) se resuelve aqui, mientras el
 * `HttpExceptionFilter` todavia puede responder un JSON de error. Despues del
 * primer byte ya no hay forma de responder un 404.
 */
export interface AlcanceExportacion {
  /**
   * Prefijo de la rama sobre los DIGITOS del codigo, o `null` para el arbol
   * completo. Digitos y no texto con puntos: el prefijo de `34.01` no casa con
   * `3401.10.00` —su propio descendiente— y la rama saldria incompleta sin que
   * nada falle.
   */
  prefijoDigitos: string | null;
  kind: ExportarArancelesDto['kind'];
  nombreArchivo: string;
}

/** Fila de `tariffs` tal como la entrega el driver `pg`. */
interface FilaArancelExportada {
  id: string;
  code: string;
  description: string;
  /** `numeric` llega como STRING: la conversion a numero ocurre UNA vez, al escribir la celda. */
  dai: string | null;
  external_reference: string | null;
  level: number;
  is_active: boolean;
  parent_code: string | null;
}

interface FilaSinonimoExportada {
  id: string;
  tariff_id: string;
  description: string;
  is_active: boolean;
}

/** Lo que la hoja de sinonimos necesita saber del arancel duenio de cada termino. */
interface ArancelDelLote {
  id: string;
  code: string;
  description: string;
}

/**
 * Una pagina de aranceles, por keyset sobre el codigo.
 *
 * Keyset y NO `OFFSET`: con `OFFSET 10000` PostgreSQL vuelve a recorrer y
 * descartar las 10,000 filas anteriores en CADA pagina, asi que el costo del
 * export crece con el cuadrado del catalogo. Con `code > $1` cada pagina entra
 * por el indice de `uq_tariffs_code`.
 *
 * El prefijo de la rama viaja SIEMPRE como parametro (`null` cuando no hay
 * rama) en vez de armar el `WHERE` por concatenacion: un criterio construido
 * dinamicamente puede quedar vacio en runtime, y en TypeORM 1.x eso lanza.
 */
const SQL_PAGINA_ARANCELES = `
  SELECT t.id, t.code, t.description, t.dai, t.external_reference, t.level, t.is_active,
         p.code AS parent_code
  FROM tariffs t
  LEFT JOIN tariffs p ON p.id = t.parent_id
  WHERE t.code > $1
    AND ($2::text IS NULL OR replace(t.code, '.', '') LIKE $2)
  ORDER BY t.code ASC
  LIMIT $3`;

/**
 * Los sinonimos de una pagina completa, en UNA consulta.
 *
 * Espejo de `TariffsService.conSinonimos`. La variante N+1 son 11,306
 * consultas; el `LEFT JOIN` contra la pagina multiplica cada arancel por su
 * numero de sinonimos y obliga a reagrupar en memoria.
 */
const SQL_SINONIMOS_DE_LA_PAGINA = `
  SELECT s.id, s.tariff_id, s.description, s.is_active
  FROM synonyms s
  WHERE s.tariff_id = ANY($1)
  ORDER BY s.tariff_id ASC, s.description ASC`;

/** El codigo del arancel raiz de una rama, para traducir `rootId` a prefijo. */
const SQL_RAIZ_DE_LA_RAMA = `SELECT t.code FROM tariffs t WHERE t.id = $1`;

/**
 * Exportacion del arbol y sus sinonimos a un archivo .xlsx, escrito en
 * streaming.
 *
 * Cuatro reglas sostienen esta clase, y ninguna es de estilo:
 *
 *  1. **Dos fases, y la frontera es el primer byte.** `prepararAlcance` valida y
 *     puede lanzar; `escribir` NUNCA relanza una vez empezado. Despues del
 *     primer byte el formato de error del repo ya no existe: el
 *     `HttpExceptionFilter` haria `status().json()` sobre una respuesta con
 *     cabeceras enviadas y reventaria dentro del propio filtro, dejando al
 *     cliente un .xlsx truncado que dice HTTP 200.
 *
 *  2. **Un fallo a media escritura tiene que VERSE.** Se aborta la respuesta
 *     (`destroy`) en vez de cerrarla: sin `Content-Length` la transferencia
 *     queda incompleta y el navegador reporta la descarga como fallida. Cerrar
 *     un zip a medias produce un archivo que Excel ABRE con menos filas, y
 *     reimportarlo deja el catalogo a medias sin que nada falle.
 *
 *  3. **Cada fila se escribe y se suelta** (`row.commit()`). Sin eso las filas se
 *     acumulan en `worksheet._rows` y el "streaming" es un buffer con otro
 *     nombre. Por lo mismo `useSharedStrings: false`: la tabla de cadenas
 *     compartidas es un diccionario GLOBAL del libro y mantendria las 11,306
 *     descripciones vivas hasta el final.
 *
 *  4. **Las hojas se escriben en SERIE.** `Aranceles` completa y cerrada, y
 *     hasta entonces `Sinonimos`. Intercalarlas parece funcionar —el archivo
 *     sale valido— porque cada `WorksheetWriter` acumula su entrada del zip: es
 *     decir, vuelve a meter todo en memoria.
 *
 * Lo que NO sale del edificio, y no es un olvido: `id` y `parent_id` (son
 * bigint de ESTA base y el importador reconstruye el arbol desde el codigo),
 * `created_by` (es el id de una persona) y las marcas de auditoria.
 */
@Injectable()
export class TariffExportService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(APP_LOGGER)
    private readonly logger: LoggerService,
  ) {}

  /**
   * Fase 1: resuelve la rama y el nombre del archivo. Puede lanzar 404.
   *
   * Todo lo que se puede validar se valida aqui, ANTES del primer byte.
   */
  async prepararAlcance(consulta: ExportarArancelesDto): Promise<AlcanceExportacion> {
    const fecha = new Date().toISOString().slice(0, 10);

    if (consulta.rootId === undefined) {
      return {
        prefijoDigitos: null,
        kind: consulta.kind,
        nombreArchivo: `arancode-completo-${fecha}.xlsx`,
      };
    }

    const filas = await this.dataSource.query<{ code: string }[]>(SQL_RAIZ_DE_LA_RAMA, [
      consulta.rootId,
    ]);
    const raiz = filas[0];
    if (raiz === undefined) {
      throw new NotFoundException('La rama indicada no existe');
    }

    // Los descendientes se acotan sobre los digitos, en un solo lugar del repo.
    const digitos = prefijoDescendientes(raiz.code);
    return {
      prefijoDigitos: digitos,
      kind: consulta.kind,
      // Nombre de archivo SOLO ASCII: un acento obliga al `filename*=UTF-8''...`
      // de RFC 5987 y cada cliente lo trata distinto.
      nombreArchivo: `arancode-rama-${digitos}-${fecha}.xlsx`,
    };
  }

  /**
   * Fase 2: escribe el .xlsx en el destino. **Nunca relanza una vez empezada.**
   *
   * El destino es un `Writable` y no la respuesta de Express a proposito: lo que
   * esta clase necesita es escribir y poder abortar, no conocer el transporte.
   */
  async escribir(alcance: AlcanceExportacion, destino: Writable): Promise<void> {
    const libro = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: destino,
      useSharedStrings: false,
      useStyles: false,
    });

    try {
      const lotes = await this.escribirAranceles(libro, alcance);
      if (alcance.kind !== 'tariffs') {
        await this.escribirSinonimos(libro, lotes);
      }
      await libro.commit();
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'error desconocido';
      // Winston escribe a archivo ROTADO: lo que se loguea queda en disco. Van
      // el alcance y el motivo; JAMAS filas ni descripciones del catalogo.
      this.logger.error(
        `Fallo la exportacion a Excel (rama ${alcance.prefijoDigitos ?? 'completa'}, ` +
          `hojas ${alcance.kind}): ${motivo}`,
      );
      // Abortar, no cerrar: un archivo roto tiene que verse roto.
      destino.destroy(error instanceof Error ? error : new Error(motivo));
    }
  }

  // =========================================================================
  // Interno
  // =========================================================================

  /**
   * Recorre los aranceles por paginas y escribe la hoja `Aranceles`.
   *
   * Devuelve los lotes de la recorrida —id, codigo y descripcion de cada
   * arancel— porque la hoja de sinonimos los necesita: la consulta de sinonimos
   * trae el `tariff_id`, y el codigo del duenio (columna A) y su descripcion
   * (columna C) salen de aqui. Volver a paginar `tariffs` en la segunda pasada
   * costaria una consulta mas por lote para traer lo mismo.
   *
   * Los lotes solo se acumulan si el libro va a llevar hoja de sinonimos: en
   * `kind: 'tariffs'` no se guarda nada entre paginas.
   */
  private async escribirAranceles(
    libro: ExcelJS.stream.xlsx.WorkbookWriter,
    alcance: AlcanceExportacion,
  ): Promise<ArancelDelLote[][]> {
    const hoja = alcance.kind === 'synonyms' ? null : libro.addWorksheet(HOJA_ARANCELES);
    if (hoja !== null) {
      // `level` y `parentCode` son INFORMATIVAS: el importador deduce el nivel
      // del codigo y recalcula el padre entre los ancestros. Ninguna se llama
      // `arancel` ni `partida`, que son alias del codigo para `mapearColumnas`.
      hoja
        .addRow([
          'code',
          'description',
          'dai',
          'level',
          'parentCode',
          'externalReference',
          'isActive',
        ])
        .commit();
    }

    const lotes: ArancelDelLote[][] = [];
    const patron = alcance.prefijoDigitos === null ? null : `${alcance.prefijoDigitos}%`;
    let ultimoCodigo = '';

    for (;;) {
      const filas = await this.dataSource.query<FilaArancelExportada[]>(SQL_PAGINA_ARANCELES, [
        ultimoCodigo,
        patron,
        TAMANO_PAGINA_EXPORTACION,
      ]);
      if (filas.length === 0) break;

      if (hoja !== null) {
        for (const fila of filas) {
          hoja
            .addRow([
              fila.code,
              fila.description,
              // "Sin DAI" y "DAI de 0%" son cosas distintas: `null` sale como
              // celda VACIA, nunca como cero.
              fila.dai === null ? null : Number(fila.dai),
              fila.level,
              fila.parent_code,
              fila.external_reference,
              fila.is_active,
            ])
            .commit();
        }
      }

      if (alcance.kind !== 'tariffs') {
        lotes.push(
          filas.map((fila) => ({ id: fila.id, code: fila.code, description: fila.description })),
        );
      }

      const ultima = filas[filas.length - 1];
      if (ultima === undefined || filas.length < TAMANO_PAGINA_EXPORTACION) break;
      ultimoCodigo = ultima.code;
    }

    // La hoja se CIERRA antes de que exista la siguiente. Ver la regla 4.
    if (hoja !== null) hoja.commit();
    return lotes;
  }

  /** Escribe la hoja `Sinonimos`: una consulta por lote, nunca una por arancel. */
  private async escribirSinonimos(
    libro: ExcelJS.stream.xlsx.WorkbookWriter,
    lotes: ArancelDelLote[][],
  ): Promise<void> {
    const hoja = libro.addWorksheet(HOJA_SINONIMOS);
    // `tariffDescription` y no `nombre`: `nombre` SI es alias de `description` y
    // el importador leeria la descripcion del arancel como si fuera el sinonimo.
    hoja.addRow(['code', 'description', 'tariffDescription', 'isActive']).commit();

    for (const lote of lotes) {
      const porId = new Map(lote.map((arancel) => [arancel.id, arancel]));
      const filas = await this.dataSource.query<FilaSinonimoExportada[]>(
        SQL_SINONIMOS_DE_LA_PAGINA,
        [lote.map((arancel) => arancel.id)],
      );

      for (const fila of filas) {
        const duenio = porId.get(fila.tariff_id);
        // Sin el codigo del duenio la fila es un termino suelto que el importador
        // no puede casar con nada: no se escribe.
        if (duenio === undefined) continue;
        hoja.addRow([duenio.code, fila.description, duenio.description, fila.is_active]).commit();
      }
    }

    hoja.commit();
  }
}
