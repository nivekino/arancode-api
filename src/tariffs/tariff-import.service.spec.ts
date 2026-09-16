import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { DataSource } from 'typeorm';
import { TariffImportService } from './tariff-import.service';

/**
 * Construye un .xlsx de verdad en memoria.
 *
 * No se mockea `exceljs`: la mitad del valor de este servicio esta en leer bien
 * un archivo real — encabezados con acentos, celdas con formula, texto
 * enriquecido, filas vacias al final. Un mock del lector probaria que el codigo
 * llama a un mock.
 */
async function crearExcel(
  filas: (string | number | null)[][],
  encabezados: string[],
): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Datos');
  hoja.addRow(encabezados);
  for (const fila of filas) hoja.addRow(fila);
  const escrito = await libro.xlsx.writeBuffer();
  return Buffer.from(escrito);
}

/** Valores que caben en una celda de los fixtures de este spec. */
type ValorDeFixture = string | number | boolean | null;

/**
 * Libro de DOS hojas con la forma exacta que produce la exportacion (feature #6).
 *
 * Los encabezados no son decorativos: `mapearColumnas` casa por igualdad exacta
 * del encabezado normalizado y se queda con el PRIMERO que aparece. `level`,
 * `parentCode`, `externalReference`, `isActive` y `tariffDescription` no estan en
 * ninguna lista de alias, asi que son inertes para el importador — y por eso la
 * columna informativa de la hoja 2 se llama `tariffDescription` y no `nombre`,
 * que SI es alias de `description`.
 */
async function crearLibroExportado(
  aranceles: ValorDeFixture[][],
  sinonimos: ValorDeFixture[][],
): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  const hojaAranceles = libro.addWorksheet('Aranceles');
  hojaAranceles.addRow([
    'code',
    'description',
    'dai',
    'level',
    'parentCode',
    'externalReference',
    'isActive',
  ]);
  for (const fila of aranceles) hojaAranceles.addRow(fila);

  const hojaSinonimos = libro.addWorksheet('Sinonimos');
  hojaSinonimos.addRow(['code', 'description', 'tariffDescription', 'isActive']);
  for (const fila of sinonimos) hojaSinonimos.addRow(fila);

  const escrito = await libro.xlsx.writeBuffer();
  return Buffer.from(escrito);
}

/**
 * `DataSource` mockeado con una transaccion que ejecuta el callback de verdad,
 * sobre repositorios en memoria. Es lo que permite probar el ORDEN de las
 * operaciones (por nivel, padres antes que hijos) sin una base real.
 */
function crearDataSource() {
  const aranceles = new Map<
    string,
    { id: string; code: string; level: number; parentId: string | null }
  >();
  const sinonimos: { tariffId: string; description: string }[] = [];
  let secuencia = 0;

  const repoTariff = {
    find: jest.fn((opciones?: { where?: { code?: { _value?: string[] } } }) => {
      const codigos = opciones?.where?.code?._value ?? [];
      return Promise.resolve([...aranceles.values()].filter((t) => codigos.includes(t.code)));
    }),
    findOne: jest.fn((opciones: { where: { code: string } }) =>
      Promise.resolve([...aranceles.values()].find((t) => t.code === opciones.where.code) ?? null),
    ),
    create: jest.fn((datos: Record<string, unknown>) => ({ ...datos })),
    save: jest.fn(
      (entidad: { id?: string; code: string; level: number; parentId: string | null }) => {
        const id = entidad.id ?? String(++secuencia);
        const guardado = { ...entidad, id };
        aranceles.set(id, guardado);
        return Promise.resolve(guardado);
      },
    ),
  };

  const repoSynonym = {
    exists: jest.fn((opciones: { where: { tariffId: string; description: string } }) =>
      Promise.resolve(
        sinonimos.some(
          (s) =>
            s.tariffId === opciones.where.tariffId && s.description === opciones.where.description,
        ),
      ),
    ),
    create: jest.fn((datos: Record<string, unknown>) => ({ ...datos })),
    save: jest.fn((entidad: { tariffId: string; description: string }) => {
      sinonimos.push(entidad);
      return Promise.resolve({ ...entidad, id: String(sinonimos.length) });
    }),
  };

  const manager = {
    getRepository: jest.fn((entidad: { name: string }) =>
      entidad.name === 'Synonym' ? repoSynonym : repoTariff,
    ),
  };

  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
  } as unknown as DataSource;

  return { dataSource, aranceles, sinonimos };
}

describe('TariffImportService - lectura del archivo', () => {
  it('rechaza un archivo que no es un xlsx valido, con un mensaje que dice que hacer', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);

    await expect(
      servicio.importarAranceles(Buffer.from('esto no es un excel'), null),
    ).rejects.toThrow(BadRequestException);
  });

  it('rechaza un archivo sin columna de codigo, nombrando los encabezados que si acepta', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel([['algo']], ['otra_cosa']);

    await expect(servicio.importarAranceles(archivo, null)).rejects.toThrow(
      /code, codigo, arancel/,
    );
  });

  /**
   * Exigir exactamente `code`, `description` y `dai` en ingles hace que un
   * archivo con "Codigo" y "Descripcion" — que es como lo produce quien captura —
   * se lea como filas vacias y se importe en silencio, sin error y sin datos.
   */
  it('reconoce encabezados en español con acentos y mayusculas', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [['0101.21.00.000', 'Caballos reproductores', 5]],
      ['Código', 'Descripción', 'DAI'],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.arancelesCreados).toBe(1);
    expect([...aranceles.values()][0]?.code).toBe('0101.21.00.000');
  });

  it('salta las filas completamente vacias sin reportarlas como rechazos', async () => {
    // Un Excel guardado desde una plantilla arrastra cientos de filas vacias al
    // final; reportarlas enterraria los rechazos de verdad.
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [
        ['01', 'Animales'],
        [null, null],
        [null, null],
      ],
      ['code', 'description'],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.rechazados).toEqual([]);
  });

  it('rechaza con su numero de fila y su motivo el renglon sin descripcion', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [
        ['01', 'Animales'],
        ['02', null],
      ],
      ['code', 'description'],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.rechazados).toEqual([{ fila: 3, code: '02', motivo: 'Sin descripcion' }]);
  });

  it('rechaza un codigo de mas de 11 digitos diciendo cuantos digitos trae', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel([['012345678901234', 'Invalido']], ['code', 'description']);

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.rechazados[0]?.motivo).toContain('15 digitos');
  });

  /**
   * Una insercion por lotes aborta el archivo completo ante un codigo repetido,
   * sin decir cual de los 8,000 renglones lo causo.
   */
  it('rechaza el segundo renglon con un codigo repetido dentro del mismo archivo', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [
        ['01', 'Animales'],
        ['01', 'Animales otra vez'],
      ],
      ['code', 'description'],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.rechazados[0]).toEqual({
      fila: 3,
      code: '01',
      motivo: 'El codigo esta repetido antes en el mismo archivo',
    });
  });

  it('limpia las etiquetas HTML de una descripcion copiada de un navegador', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [['01', '<span>  Animales   vivos </span>']],
      ['code', 'description'],
    );

    await servicio.importarAranceles(archivo, null);

    const guardado = [...aranceles.values()][0] as unknown as { description: string } | undefined;
    expect(guardado?.description).toBe('Animales vivos');
  });

  it('lee el DAI con coma decimal, que es como se captura en español', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel([['01', 'Animales', '5,50']], ['code', 'description', 'dai']);

    await servicio.importarAranceles(archivo, null);

    const guardado = [...aranceles.values()][0] as unknown as { dai: string | null } | undefined;
    expect(guardado?.dai).toBe('5.50');
  });
});

describe('TariffImportService - importacion de aranceles', () => {
  /**
   * Resolver el padre contra un arreglo en memoria con solo lo insertado en la
   * corrida deja sin padre a un arancel cuyo padre ya estaba en la base. Esta
   * prueba fija que los niveles se procesan de 1 a 5 y que el hijo encuentra al
   * padre insertado en el mismo archivo.
   */
  it('asigna como padre el ancestro insertado antes en la misma corrida', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    // El nivel 5 va PRIMERO en el archivo: el servicio tiene que reordenar.
    const archivo = await crearExcel(
      [
        ['0101.21.00.000', 'Caballos reproductores'],
        ['01', 'Animales vivos'],
      ],
      ['code', 'description'],
    );

    await servicio.importarAranceles(archivo, null);

    const capitulo = [...aranceles.values()].find((t) => t.code === '01');
    const arancel = [...aranceles.values()].find((t) => t.code === '0101.21.00.000');
    expect(arancel?.parentId).toBe(capitulo?.id);
  });

  it('deja sin padre un arancel cuyos ancestros no existen, en vez de fallar', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel([['9901.21.00.000', 'Huerfano']], ['code', 'description']);

    await servicio.importarAranceles(archivo, null);

    expect([...aranceles.values()][0]?.parentId).toBeNull();
  });

  it('informa el resumen con lo creado, lo actualizado y lo rechazado', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel(
      [
        ['01', 'Animales'],
        ['02', null],
      ],
      ['code', 'description'],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado).toMatchObject({
      modo: 'tariffs',
      filasLeidas: 2,
      arancelesCreados: 1,
      arancelesActualizados: 0,
      sinonimosCreados: 0,
    });
  });
});

describe('TariffImportService - importacion de sinonimos', () => {
  /**
   * La prueba central del modo sinonimos: insertar el termino como una fila de
   * `tariffs` con `level => 5` es lo que produce relaciones nivel 5 -> nivel 5,
   * de las que en los datos reales hay 158. Esta prueba fija que el sinonimo va a
   * la tabla de sinonimos.
   */
  it('escribe en la tabla de sinonimos y no como un arancel de nivel 5', async () => {
    const { dataSource, sinonimos, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    // Primero se carga el arancel al que pertenece.
    await servicio.importarAranceles(
      await crearExcel([['0901.21.00.000', 'Cafe']], ['code', 'description']),
      null,
    );
    const arancelesAntes = aranceles.size;

    const resultado = await servicio.importarSinonimos(
      await crearExcel([['0901.21.00.000', 'Cafe molido sin descafeinar']], ['codigo', 'sinonimo']),
      null,
    );

    expect(resultado.sinonimosCreados).toBe(1);
    expect(sinonimos).toEqual([
      expect.objectContaining({ description: 'Cafe molido sin descafeinar' }),
    ]);
    expect(aranceles.size).toBe(arancelesAntes);
  });

  it('rechaza el renglon cuyo codigo no existe ni como ancestro', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);

    const resultado = await servicio.importarSinonimos(
      await crearExcel([['9901.21.00.000', 'Termino suelto']], ['codigo', 'sinonimo']),
      null,
    );

    expect(resultado.rechazados[0]?.motivo).toContain('No existe ningun arancel');
  });

  it('rechaza un sinonimo que el arancel ya tiene, sin abortar el resto del archivo', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    await servicio.importarAranceles(
      await crearExcel([['0901.21.00.000', 'Cafe']], ['code', 'description']),
      null,
    );
    const termino = 'Cafe molido';
    await servicio.importarSinonimos(
      await crearExcel([['0901.21.00.000', termino]], ['codigo', 'sinonimo']),
      null,
    );

    const segunda = await servicio.importarSinonimos(
      await crearExcel([['0901.21.00.000', termino]], ['codigo', 'sinonimo']),
      null,
    );

    expect(segunda.rechazados[0]?.motivo).toBe('El arancel ya tiene ese sinonimo');
  });
});

/**
 * Correcciones del importador que la feature #6 `exportacion_a_excel` exige
 * (diseño §4.5, autorizadas por Kevin). Sin ellas el criterio 2 de `acceptance`
 * —"el archivo exportado se puede volver a importar sin perder ni duplicar
 * nada"— es inalcanzable, por bien que este el exportador.
 */
describe('TariffImportService - deduplicacion segun el modo', () => {
  /**
   * El defecto que se corrige, y que hoy esta EN PRODUCCION: `leerArchivo`
   * deduplica por codigo sin distinguir el modo, y un archivo de sinonimos tiene
   * por definicion el mismo codigo repetido una vez por termino. Hoy
   * `POST /api/tariffs/import/synonyms` conserva solo el PRIMER sinonimo de cada
   * arancel y rechaza el resto, sin que nada falle.
   */
  it('importa todos los sinonimos de un mismo arancel, no solo el primero', async () => {
    const { dataSource, sinonimos } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    await servicio.importarAranceles(
      await crearExcel([['0901.21.00.000', 'Cafe sin descafeinar']], ['code', 'description']),
      null,
    );

    const resultado = await servicio.importarSinonimos(
      await crearExcel(
        [
          ['0901.21.00.000', 'Cafe molido sin descafeinar'],
          ['0901.21.00.000', 'Cafe tostado en grano'],
        ],
        ['codigo', 'sinonimo'],
      ),
      null,
    );

    expect(resultado.sinonimosCreados).toBe(2);
    expect(sinonimos.map((s) => s.description)).toEqual([
      'Cafe molido sin descafeinar',
      'Cafe tostado en grano',
    ]);
  });

  /**
   * La restriccion real de la base para un sinonimo es `UNIQUE (tariff_id,
   * description)`, no el codigo a secas: la pareja es la que se deduplica, y el
   * rechazo conserva su numero de fila y su motivo.
   */
  it('rechaza el mismo sinonimo repetido en el archivo, que es la restriccion real de la base', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    await servicio.importarAranceles(
      await crearExcel([['0901.21.00.000', 'Cafe sin descafeinar']], ['code', 'description']),
      null,
    );

    const resultado = await servicio.importarSinonimos(
      await crearExcel(
        [
          ['0901.21.00.000', 'Cafe molido'],
          ['0901.21.00.000', 'Cafe molido'],
        ],
        ['codigo', 'sinonimo'],
      ),
      null,
    );

    expect(resultado.sinonimosCreados).toBe(1);
    expect(resultado.rechazados).toEqual([
      {
        fila: 3,
        code: '0901.21.00.000',
        motivo: 'El sinonimo esta repetido antes en el mismo archivo',
      },
    ]);
  });

  /**
   * La contraparte: en modo aranceles el codigo SIGUE siendo la llave que se
   * deduplica. Aflojar los dos modos a la vez dejaria pasar dos filas con el
   * mismo codigo y la segunda pisaria a la primera sin decirlo.
   */
  it('sigue rechazando el codigo repetido cuando lo que se importan son aranceles', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);

    const resultado = await servicio.importarAranceles(
      await crearExcel(
        [
          ['01', 'Animales vivos'],
          ['01', 'Animales vivos, otra captura'],
        ],
        ['code', 'description'],
      ),
      null,
    );

    expect(resultado.arancelesCreados).toBe(1);
    expect(resultado.rechazados).toEqual([
      { fila: 3, code: '01', motivo: 'El codigo esta repetido antes en el mismo archivo' },
    ]);
  });
});

describe('TariffImportService - seleccion de hoja por nombre', () => {
  it('la importacion de aranceles lee la hoja Aranceles del archivo exportado', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearLibroExportado(
      [['09.01', 'Cafe, incluso tostado', 0, 2, '09', null, true]],
      [['09.01', 'Cafe molido sin descafeinar', 'Cafe, incluso tostado', true]],
    );

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.arancelesCreados).toBe(1);
    expect([...aranceles.values()].map((t) => t.code)).toEqual(['09.01']);
  });

  /**
   * El agujero que cierra la correccion (b) del diseño §4.5, y es el caro: con
   * `worksheets[0]` a secas, subir el libro exportado a `/import/synonyms` daria
   * de alta las DESCRIPCIONES DE LOS 11,306 ARANCELES como sinonimos. Corrupcion
   * masiva y silenciosa, en espejo exacto del defecto que la regla 1 de la clase
   * existe para evitar.
   */
  it('la importacion de sinonimos lee la hoja Sinonimos y no la de aranceles', async () => {
    const { dataSource, sinonimos } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearLibroExportado(
      [['09.01', 'Cafe, incluso tostado', 0, 2, '09', null, true]],
      [['09.01', 'Cafe molido sin descafeinar', 'Cafe, incluso tostado', true]],
    );
    await servicio.importarAranceles(archivo, null);

    const resultado = await servicio.importarSinonimos(archivo, null);

    expect(resultado.sinonimosCreados).toBe(1);
    expect(sinonimos.map((s) => s.description)).toEqual(['Cafe molido sin descafeinar']);
  });

  /**
   * Compatibilidad hacia atras: todos los archivos que existen hoy tienen UNA
   * hoja, con el nombre que le puso quien lo guardo. Si no aparece la hoja por
   * nombre, se cae a `worksheets[0]` y se lee exactamente igual que hasta hoy.
   */
  it('un archivo de una sola hoja se sigue leyendo igual que hasta hoy', async () => {
    const { dataSource, aranceles } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearExcel([['01', 'Animales vivos']], ['code', 'description']);

    const resultado = await servicio.importarAranceles(archivo, null);

    expect(resultado.arancelesCreados).toBe(1);
    expect([...aranceles.values()][0]?.code).toBe('01');
  });

  /**
   * El criterio 2 de `acceptance` visto desde el importador: la reimportacion es
   * reentrante y no destructiva. Lo que existe se ACTUALIZA; no se duplica ni se
   * pierde. La ida y vuelta completa contra PostgreSQL real es el Nivel B (B11).
   */
  it('reimportar el archivo exportado actualiza y no crea ningun arancel', async () => {
    const { dataSource } = crearDataSource();
    const servicio = new TariffImportService(dataSource);
    const archivo = await crearLibroExportado(
      [
        ['09', 'Cafe, te, yerba mate y especias', null, 1, null, null, true],
        ['09.01', 'Cafe, incluso tostado', 0, 2, '09', null, true],
      ],
      [['09.01', 'Cafe molido sin descafeinar', 'Cafe, incluso tostado', true]],
    );
    await servicio.importarAranceles(archivo, null);

    const segunda = await servicio.importarAranceles(archivo, null);

    expect(segunda.arancelesCreados).toBe(0);
    expect(segunda.arancelesActualizados).toBe(2);
  });
});
