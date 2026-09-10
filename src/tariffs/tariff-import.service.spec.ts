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
   * El origen aplicaba `strtolower` a los encabezados y exigia exactamente
   * `code`, `description` y `dai` en ingles. Un archivo con "Codigo" y
   * "Descripcion" — que es como lo produce quien captura — se leia como filas
   * vacias y se importaba en silencio, sin error y sin datos.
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
   * `insertBatch` del origen abortaba el lote completo ante un codigo repetido,
   * sin decir cual de los 8,000 renglones lo causaba.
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
   * El origen resolvia el padre contra un arreglo en memoria que SOLO contenia
   * lo insertado en esa corrida: un arancel cuyo padre ya estaba en la base
   * quedaba sin padre. Esta prueba fija que los niveles se procesan de 1 a 5 y
   * que el hijo encuentra al padre insertado en el mismo archivo.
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
   * La diferencia mas importante con el origen: `import_synonyms` construia
   * filas con `level => 5` y las insertaba en la tabla **tariffs**. De ahi salen
   * los 7,918 aranceles de nivel 5 y las 158 relaciones nivel 5 -> nivel 5 del
   * volcado. Esta prueba fija que el sinonimo va a la tabla de sinonimos.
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
