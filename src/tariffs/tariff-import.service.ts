import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { DataSource, In } from 'typeorm';
import { Synonym } from './entities/synonym.entity';
import { Tariff } from './entities/tariff.entity';
import { TariffLevel } from './enums/tariff-level.enum';
import { codigosAncestros, normalizarCodigo, soloDigitos } from './tariff-code';

/** Renglon del archivo, ya normalizado. */
interface RenglonImportado {
  fila: number;
  code: string;
  level: TariffLevel;
  description: string;
  dai: number | null;
}

/** Motivo por el que un renglon no se pudo procesar. */
export interface RenglonRechazado {
  fila: number;
  motivo: string;
  code: string | null;
}

export interface ResultadoImportacion {
  modo: 'tariffs' | 'synonyms';
  filasLeidas: number;
  arancelesCreados: number;
  arancelesActualizados: number;
  sinonimosCreados: number;
  rechazados: RenglonRechazado[];
}

/** Tamaño maximo del archivo, en bytes. */
export const TAMANO_MAXIMO_ARCHIVO = 5 * 1024 * 1024;

/** Renglones maximos por archivo: cota para no quedarse sin memoria. */
const MAXIMO_RENGLONES = 20000;

/**
 * Hoja que le toca a cada modo en un libro de varias hojas.
 *
 * Son los nombres que produce la exportacion (`TariffExportService`) y por eso
 * son CONTRATO entre las dos mitades del ciclo.
 */
const HOJA_DEL_MODO: Readonly<Record<ResultadoImportacion['modo'], string>> = {
  tariffs: 'Aranceles',
  synonyms: 'Sinonimos',
};

/** Motivo del rechazo por repetido, que depende de la llave de cada modo. */
const MOTIVO_REPETIDO: Readonly<Record<ResultadoImportacion['modo'], string>> = {
  tariffs: 'El codigo esta repetido antes en el mismo archivo',
  synonyms: 'El sinonimo esta repetido antes en el mismo archivo',
};

/**
 * Hoja de la que se lee, segun el modo, con caida a la primera del libro.
 *
 * La caida es lo que conserva la compatibilidad: todos los archivos que existen
 * hoy tienen UNA hoja con el nombre que le puso quien la guardo, y se siguen
 * leyendo igual. Lo que cierra es el agujero contrario: subir el libro
 * exportado —con sus dos hojas— a `/import/synonyms` leia `worksheets[0]`, es
 * decir la hoja `Aranceles`, y daba de alta las DESCRIPCIONES de los aranceles
 * como sinonimos. Corrupcion masiva y silenciosa, en espejo exacto del defecto
 * que la regla 1 de esta clase existe para evitar.
 */
function hojaDelModo(
  libro: ExcelJS.Workbook,
  modo: ResultadoImportacion['modo'],
): ExcelJS.Worksheet | undefined {
  return libro.getWorksheet(HOJA_DEL_MODO[modo]) ?? libro.worksheets[0];
}

/**
 * Llave con la que se detecta un renglon repetido DENTRO del mismo archivo.
 *
 * Es distinta por modo porque la restriccion real de la base es distinta: para
 * un arancel es `UNIQUE (code)`, y para un sinonimo `UNIQUE (tariff_id,
 * description)`. Deduplicar los sinonimos por el codigo a secas descarta todos
 * los terminos de un arancel menos el primero — que es precisamente lo que un
 * archivo de sinonimos tiene por definicion.
 */
function claveDeDuplicado(
  modo: ResultadoImportacion['modo'],
  code: string,
  description: string,
): string {
  // El separador es un caracter que el CODIGO no puede contener (solo admite
  // digitos y puntos), asi que la pareja se reconstruye sin ambiguedad. Con una
  // simple concatenacion, `('01', '02X')` y `('0102', 'X')` colisionarian.
  return modo === 'tariffs' ? code : `${code}|${description}`;
}

/**
 * Importacion de aranceles y de sinonimos desde Excel o CSV.
 *
 * Cuatro reglas que sostienen esta clase, y ninguna es de estilo:
 *
 *  1. **El modo `synonyms` escribe en la tabla `synonyms`.** Guardar el texto de
 *     un sinonimo como si fuera un arancel de nivel 5 es lo que produce
 *     relaciones nivel 5 -> nivel 5; en los datos reales hay 158 asi.
 *
 *  2. **Nunca se reasigna la coleccion que se esta recorriendo.** Armar la fila a
 *     insertar sobre la misma variable del bucle deja la respuesta con la ultima
 *     fila en vez del resumen de la importacion, y el bucle parece funcionar.
 *
 *  3. **Duplicados detectados y reportados.** Una insercion por lotes sobre 8,000
 *     renglones con un codigo repetido aborta el lote entero sin decir cual. Aqui
 *     cada renglon rechazado sale con su numero de fila y su motivo.
 *
 *  4. **Reentrante y no destructiva.** Un codigo que ya existe se ACTUALIZA
 *     (descripcion y DAI) en vez de duplicarse, lo que hace que volver a subir el
 *     archivo corregido sea la forma normal de trabajar.
 */
@Injectable()
export class TariffImportService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Importa aranceles: crea los que no existen, actualiza los que si, y les
   * asigna padre.
   *
   * El orden importa y es la razon por la que esto no es una insercion por lotes: un
   * arancel solo puede apuntar a un padre que ya este en la tabla. Se procesa
   * **por nivel, de 1 a 5**, y dentro de cada nivel se resuelve el padre contra
   * lo que ya existe — incluido lo insertado por los niveles anteriores en esta
   * misma corrida. El padre se resuelve contra la BASE y no contra un arreglo en
   * memoria con lo insertado en esta corrida: con lo segundo, un arancel cuyo
   * padre ya estaba en la tabla queda sin padre.
   */
  async importarAranceles(buffer: Buffer, usuarioId: string | null): Promise<ResultadoImportacion> {
    const { renglones, rechazados } = await this.leerArchivo(buffer, 'tariffs');

    let creados = 0;
    let actualizados = 0;

    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Tariff);

      // Por nivel ascendente: los padres se insertan antes que los hijos.
      const porNivel = new Map<TariffLevel, RenglonImportado[]>();
      for (const r of renglones) {
        const lista = porNivel.get(r.level) ?? [];
        lista.push(r);
        porNivel.set(r.level, lista);
      }

      for (const nivel of [1, 2, 3, 4, 5] as TariffLevel[]) {
        const delNivel = porNivel.get(nivel) ?? [];
        if (delNivel.length === 0) continue;

        const codigos = delNivel.map((r) => r.code);
        const existentes = await repo.find({ where: { code: In(codigos) } });
        const porCodigo = new Map(existentes.map((t) => [t.code, t]));

        for (const renglon of delNivel) {
          const existente = porCodigo.get(renglon.code);

          if (existente) {
            existente.description = renglon.description;
            existente.dai = renglon.dai === null ? null : renglon.dai.toFixed(2);
            await repo.save(existente);
            actualizados++;
            continue;
          }

          const parentId = await this.resolverPadre(manager, renglon.code, renglon.level);
          await repo.save(
            repo.create({
              code: renglon.code,
              description: renglon.description,
              dai: renglon.dai === null ? null : renglon.dai.toFixed(2),
              level: renglon.level,
              parentId,
              isActive: true,
              createdBy: usuarioId,
            }),
          );
          creados++;
        }
      }
    });

    return {
      modo: 'tariffs',
      filasLeidas: renglones.length + rechazados.length,
      arancelesCreados: creados,
      arancelesActualizados: actualizados,
      sinonimosCreados: 0,
      rechazados,
    };
  }

  /**
   * Importa sinonimos: cada renglon aporta un termino a un arancel existente.
   *
   * El casamiento prueba desde el codigo COMPLETO hacia arriba, no truncando
   * siempre a nivel 4: un archivo que trae el codigo de 11 digitos debe pegarle al
   * arancel de 11 digitos, no a su abuelo de 8. Con el truncado fijo, todos los
   * sinonimos de una subpartida terminan colgados del mismo arancel de nivel 4.
   */
  async importarSinonimos(buffer: Buffer, usuarioId: string | null): Promise<ResultadoImportacion> {
    const { renglones, rechazados } = await this.leerArchivo(buffer, 'synonyms');

    let creados = 0;

    await this.dataSource.transaction(async (manager) => {
      const repoSyn = manager.getRepository(Synonym);

      for (const renglon of renglones) {
        const tariffId = await this.buscarArancelParaSinonimo(manager, renglon);
        if (tariffId === null) {
          rechazados.push({
            fila: renglon.fila,
            code: renglon.code,
            motivo: 'No existe ningun arancel para ese codigo ni para sus ancestros',
          });
          continue;
        }

        // El UNIQUE (tariff_id, description) hace que un sinonimo repetido sea un
        // 23505. Se comprueba antes para poder reportarlo como renglon rechazado
        // en vez de abortar la transaccion completa por un duplicado.
        const yaExiste = await repoSyn.exists({
          where: { tariffId, description: renglon.description },
        });
        if (yaExiste) {
          rechazados.push({
            fila: renglon.fila,
            code: renglon.code,
            motivo: 'El arancel ya tiene ese sinonimo',
          });
          continue;
        }

        await repoSyn.save(
          repoSyn.create({
            tariffId,
            description: renglon.description,
            isActive: true,
            createdBy: usuarioId,
          }),
        );
        creados++;
      }
    });

    return {
      modo: 'synonyms',
      filasLeidas: renglones.length + rechazados.length,
      arancelesCreados: 0,
      arancelesActualizados: 0,
      sinonimosCreados: creados,
      rechazados,
    };
  }

  // =========================================================================
  // Interno
  // =========================================================================

  /**
   * Lee el archivo y devuelve los renglones validos y los rechazados.
   *
   * Reconoce las columnas por NOMBRE de encabezado, en minusculas y sin acentos,
   * aceptando los alias en español ademas de `code`, `description` y `dai`.
   * Exigir solo los tres nombres en ingles hace que un archivo con "Codigo" y
   * "Descripcion" — que es como los produce quien captura — se lea como filas
   * vacias y se importe en silencio.
   *
   * **Recibe el modo, y no es decorativo.** De el dependen las dos unicas cosas
   * que esta lectura hace distinto segun para que se lea el archivo: la hoja que
   * toma (`hojaDelModo`) y la llave con la que deduplica (`claveDeDuplicado`).
   * Con una lectura ciega al modo, un archivo de sinonimos —que por definicion
   * repite el codigo una vez por termino— conservaba solo el PRIMER sinonimo de
   * cada arancel y rechazaba el resto.
   */
  private async leerArchivo(
    buffer: Buffer,
    modo: ResultadoImportacion['modo'],
  ): Promise<{ renglones: RenglonImportado[]; rechazados: RenglonRechazado[] }> {
    const libro = new ExcelJS.Workbook();
    try {
      // Se pasa un ArrayBuffer y no el Buffer de Node que entrega multer.
      // Motivo de tipos, no de runtime (los dos funcionan): exceljs declara
      //  en el ambito GLOBAL, lo que
      // choca con el  de @types/node (un Uint8Array). Con el Buffer de
      // Node el typecheck falla; con un ArrayBuffer el tipo declarado y el valor
      // coinciden y no hace falta ninguna asercion.
      await libro.xlsx.load(aArrayBuffer(buffer));
    } catch {
      throw new BadRequestException(
        'No se pudo leer el archivo. Debe ser un .xlsx valido (si es .csv, guardalo como Excel).',
      );
    }

    const hoja = hojaDelModo(libro, modo);
    if (!hoja) {
      throw new BadRequestException('El archivo no tiene ninguna hoja de calculo.');
    }
    if (hoja.rowCount > MAXIMO_RENGLONES) {
      throw new BadRequestException(
        `El archivo trae ${hoja.rowCount} renglones y el maximo es ${MAXIMO_RENGLONES}. Partelo en varios.`,
      );
    }

    const encabezado = hoja.getRow(1);
    const columnas = this.mapearColumnas(encabezado);

    if (columnas.code === null) {
      throw new BadRequestException(
        'El archivo no tiene una columna de codigo. Se aceptan los encabezados: code, codigo, arancel.',
      );
    }
    if (columnas.description === null) {
      throw new BadRequestException(
        'El archivo no tiene una columna de descripcion. Se aceptan: description, descripcion, sinonimo.',
      );
    }

    const renglones: RenglonImportado[] = [];
    const rechazados: RenglonRechazado[] = [];
    const vistos = new Set<string>();

    for (let n = 2; n <= hoja.rowCount; n++) {
      const fila = hoja.getRow(n);
      const codeCrudo = textoDeCelda(fila.getCell(columnas.code));
      const descripcionCruda = textoDeCelda(fila.getCell(columnas.description));

      // Renglon completamente vacio: se salta sin reportarlo. Un Excel guardado
      // desde una plantilla arrastra cientos de filas vacias al final, y
      // reportarlas todas enterraria los rechazos de verdad.
      if (codeCrudo === '' && descripcionCruda === '') continue;

      if (codeCrudo === '') {
        rechazados.push({ fila: n, code: null, motivo: 'Sin codigo' });
        continue;
      }
      if (descripcionCruda === '') {
        rechazados.push({ fila: n, code: codeCrudo, motivo: 'Sin descripcion' });
        continue;
      }

      const normalizado = normalizarCodigo(codeCrudo);
      if (normalizado === null) {
        rechazados.push({
          fila: n,
          code: codeCrudo,
          motivo: `El codigo tiene ${soloDigitos(codeCrudo).length} digitos y no corresponde a ningun nivel (se esperan 1 a 11)`,
        });
        continue;
      }

      const descripcion = limpiarDescripcion(descripcionCruda);
      const clave = claveDeDuplicado(modo, normalizado.code, descripcion);
      if (vistos.has(clave)) {
        rechazados.push({ fila: n, code: normalizado.code, motivo: MOTIVO_REPETIDO[modo] });
        continue;
      }
      vistos.add(clave);

      renglones.push({
        fila: n,
        code: normalizado.code,
        level: normalizado.level,
        description: descripcion,
        dai: columnas.dai === null ? null : numeroDeCelda(fila.getCell(columnas.dai)),
      });
    }

    return { renglones, rechazados };
  }

  /** Encabezado -> indice de columna, por alias en español e ingles. */
  private mapearColumnas(encabezado: ExcelJS.Row): {
    code: number | null;
    description: number | null;
    dai: number | null;
  } {
    const alias = {
      code: ['code', 'codigo', 'arancel', 'partida'],
      description: ['description', 'descripcion', 'sinonimo', 'termino', 'nombre'],
      dai: ['dai', 'arancel dai', 'porcentaje', 'tasa'],
    };

    const encontrado: { code: number | null; description: number | null; dai: number | null } = {
      code: null,
      description: null,
      dai: null,
    };

    encabezado.eachCell((celda, indice) => {
      const nombre = normalizarEncabezado(textoDeCelda(celda));
      for (const [campo, valores] of Object.entries(alias)) {
        const llave = campo as keyof typeof alias;
        if (encontrado[llave] === null && valores.includes(nombre)) {
          encontrado[llave] = indice;
        }
      }
    });

    return encontrado;
  }

  private async resolverPadre(
    manager: { getRepository: DataSource['getRepository'] },
    code: string,
    level: TariffLevel,
  ): Promise<string | null> {
    const candidatos = codigosAncestros(code, level);
    if (candidatos.length === 0) return null;

    const existentes = await manager
      .getRepository(Tariff)
      .find({ where: { code: In(candidatos) }, select: { id: true, code: true } });
    const porCodigo = new Map(existentes.map((t) => [t.code, t.id]));

    for (const candidato of candidatos) {
      const id = porCodigo.get(candidato);
      if (id !== undefined) return id;
    }
    return null;
  }

  /**
   * Arancel al que pertenece un sinonimo: primero el codigo exacto, y si no
   * existe, sus ancestros del mas cercano al mas lejano.
   */
  private async buscarArancelParaSinonimo(
    manager: { getRepository: DataSource['getRepository'] },
    renglon: RenglonImportado,
  ): Promise<string | null> {
    const repo = manager.getRepository(Tariff);

    const exacto = await repo.findOne({
      where: { code: renglon.code },
      select: { id: true },
    });
    if (exacto) return exacto.id;

    return this.resolverPadre(manager, renglon.code, renglon.level);
  }
}

/**
 * Vista del Buffer de Node como ArrayBuffer, sin copiar los bytes.
 *
 *  y  no son decorativos: un Buffer de Node puede ser
 * una VENTANA sobre un ArrayBuffer mas grande y compartido (Node reutiliza un
 * pool para buffers pequeños). Pasar `buffer.buffer` a secas entregaria todo el
 * pool — es decir, bytes de otras peticiones — y exceljs leeria basura o datos
 * ajenos.
 */
function aArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

/**
 * Texto de una celda de Excel.
 *
 * `ExcelJS.CellValue` es una union de nueve formas, y cinco de ellas son objetos:
 * formula, formula compartida, texto enriquecido, hipervinculo y celda con error.
 * Se resuelven una por una en vez de con un `String(valor)` de cajon, porque
 * `String()` sobre cualquiera de esos objetos devuelve `"[object Object]"` — un
 * codigo de arancel que se importaria como ese literal, o una descripcion que
 * queda con esa cadena en la base sin que nada falle. El linter lo marca
 * (`no-base-to-string`); esta funcion existe para no tener que apagarlo.
 */
function textoDeCelda(celda: ExcelJS.Cell): string {
  return textoDeValor(celda.value);
}

function textoDeValor(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor).trim();
  if (valor instanceof Date) return valor.toISOString();

  // Texto enriquecido (celda con partes en negrita, color, etc.): se concatenan
  // los fragmentos. Es comun cuando el archivo se armo copiando de un navegador.
  if ('richText' in valor) {
    return valor.richText
      .map((f) => f.text)
      .join('')
      .trim();
  }

  // Celda con formula: interesa el RESULTADO, no la formula. El resultado puede
  // ser a su vez una celda con error, asi que se resuelve recursivamente en vez
  // de convertirlo a texto directo.
  if ('result' in valor) {
    return textoDeValor(valor.result);
  }

  // Hipervinculo: el texto visible, no la URL.
  if ('text' in valor) {
    return valor.text.trim();
  }

  // Celda con error (#N/A, #VALUE!): no hay texto util. Devolver el codigo de
  // error importaria "#N/A" como si fuera un dato.
  return '';
}

function numeroDeCelda(celda: ExcelJS.Cell): number | null {
  const texto = textoDeCelda(celda);
  if (texto === '') return null;
  // La coma decimal es lo normal en un archivo capturado en español: "5,50".
  const n = Number(texto.replace(',', '.').replace('%', ''));
  return Number.isFinite(n) ? n : null;
}

function normalizarEncabezado(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Limpia una descripcion: quita etiquetas HTML y colapsa espacios.
 *
 * Hace falta porque los archivos vienen de copiar y pegar de un navegador y
 * traen `<span>`, `&nbsp;` y saltos de linea dentro de la celda.
 */
function limpiarDescripcion(texto: string): string {
  return texto
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
