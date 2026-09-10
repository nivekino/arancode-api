import { NotFoundException } from '@nestjs/common';
import type { DataSource, Repository, SelectQueryBuilder } from 'typeorm';
import { SearchScope } from '../searches/search-scope.enum';
import type { SearchesService } from '../searches/searches.service';
import type { Synonym } from './entities/synonym.entity';
import type { Tariff } from './entities/tariff.entity';
import { TariffLevel } from './enums/tariff-level.enum';
import { TariffsService, normalizarTermino } from './tariffs.service';

/**
 * Constructor de consultas encadenable. Igual que en searches.service.spec:
 * cada metodo devuelve el mismo objeto, y las afirmaciones son sobre las
 * LLAMADAS, no sobre el SQL — el SQL lo genera TypeORM y probarlo seria probar
 * la libreria.
 */
/**
 * Metodos del constructor de consultas que este spec necesita simular. Se
 * declara el tipo en vez de usar `Record<string, jest.Mock>`: con el indice
 * generico, TypeScript no puede resolver la llamada y el linter estricto la
 * marca como insegura en cada linea del archivo.
 */
interface QueryBuilderMock {
  select: jest.Mock;
  addSelect: jest.Mock;
  where: jest.Mock;
  andWhere: jest.Mock;
  innerJoin: jest.Mock;
  groupBy: jest.Mock;
  orderBy: jest.Mock;
  limit: jest.Mock;
  offset: jest.Mock;
  setParameter: jest.Mock;
  clone: jest.Mock;
  getRawMany: jest.Mock;
  getRawOne: jest.Mock;
  execute: jest.Mock;
}

/**
 * Constructor de consultas encadenable: cada metodo devuelve el mismo objeto.
 *
 * Las afirmaciones son sobre las LLAMADAS (que se filtro por parent_id, que se
 * aplico el limite) y no sobre el SQL generado, que es detalle de TypeORM:
 * probar el SQL seria probar la libreria.
 */
function crearQueryBuilder(): QueryBuilderMock {
  const qb: Partial<QueryBuilderMock> = {};
  const encadenables = [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'innerJoin',
    'groupBy',
    'orderBy',
    'limit',
    'offset',
    'setParameter',
    'clone',
  ] as const;
  for (const metodo of encadenables) {
    qb[metodo] = jest.fn(() => qb as QueryBuilderMock);
  }
  qb.getRawMany = jest.fn().mockResolvedValue([]);
  qb.getRawOne = jest.fn().mockResolvedValue(undefined);
  qb.execute = jest.fn().mockResolvedValue({ affected: 0 });
  return qb as QueryBuilderMock;
}

/** Vista del mock como el tipo que espera TypeORM. */
const comoQueryBuilder = (qb: QueryBuilderMock): SelectQueryBuilder<Tariff> =>
  qb as unknown as SelectQueryBuilder<Tariff>;

/** Fila cruda como la devuelve la consulta base del arbol. */
const filaCafe = {
  id: '4117',
  parent_id: '4100',
  code: '0901.21.00.000',
  description: 'Cafe sin descafeinar',
  dai: '5.00',
  external_reference: null,
  level: TariffLevel.ArancelNacional,
  is_active: true,
  created_at: new Date('2025-10-08T18:04:08.000Z'),
  updated_at: new Date('2025-10-08T18:04:08.000Z'),
  has_children: false,
};

function crearServicio() {
  const qbTariff = crearQueryBuilder();
  const qbSynonym = crearQueryBuilder();

  const tariffs = {
    createQueryBuilder: jest.fn(() => comoQueryBuilder(qbTariff)),
    exists: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<Repository<Tariff>>;

  const synonyms = {
    createQueryBuilder: jest.fn(() => comoQueryBuilder(qbSynonym)),
    save: jest.fn(),
    create: jest.fn((d: unknown) => d),
    findOne: jest.fn(),
    delete: jest.fn(),
  } as unknown as jest.Mocked<Repository<Synonym>>;

  const dataSource = {
    transaction: jest.fn(),
    query: jest.fn(),
  } as unknown as jest.Mocked<DataSource>;

  const searches = { registrar: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<
    Pick<SearchesService, 'registrar'>
  >;

  const servicio = new TariffsService(
    tariffs,
    synonyms,
    dataSource,
    searches as unknown as SearchesService,
  );

  return { servicio, tariffs, synonyms, dataSource, searches, qbTariff, qbSynonym };
}

describe('normalizarTermino', () => {
  /**
   * Tiene que aplicar la MISMA normalizacion que `arancode_normalizar()` de
   * PostgreSQL. Si difieren, el patron LIKE no casa con el valor guardado en el
   * indice y la busqueda devuelve menos de lo que deberia — sin ningun error.
   */
  it('quita los acentos, igual que unaccent en PostgreSQL', () => {
    expect(normalizarTermino('CRUSTÁCEOS')).toBe('crustaceos');
  });

  it('baja a minusculas', () => {
    expect(normalizarTermino('Café Molido')).toBe('cafe molido');
  });

  it('recorta los espacios de los extremos pero conserva los internos', () => {
    expect(normalizarTermino('  cafe  molido  ')).toBe('cafe  molido');
  });

  it('deja intacto un termino que ya esta normalizado', () => {
    expect(normalizarTermino('cafe')).toBe('cafe');
  });

  /**
   * La enie TAMBIEN se pierde, y esta bien que se pierda: el `unaccent` de
   * PostgreSQL mapea ñ a n en sus reglas por omision, asi que los dos lados
   * coinciden — que es el unico requisito. En la practica es lo deseable: quien
   * busca "pina" encuentra "piña" y al reves.
   *
   * Si algun dia se decide conservarla, hay que cambiarlo en los DOS lados (esta
   * funcion y `arancode_normalizar` en sql/001-esquema.sql) y RECONSTRUIR los
   * indices, porque el indice guarda el resultado de la funcion.
   */
  it('tambien quita la tilde de la enie, igual que unaccent en PostgreSQL', () => {
    expect(normalizarTermino('PIÑA')).toBe('pina');
  });
});

describe('TariffsService.listar', () => {
  it('filtra por raices cuando se pide roots', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '99' });

    await servicio.listar({ roots: true, take: 100, skip: 0 });

    expect(qbTariff.andWhere).toHaveBeenCalledWith('t.parent_id IS NULL');
  });

  it('filtra por rama cuando se pasa parentId', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '3' });

    await servicio.listar({ parentId: '4100', roots: false, take: 100, skip: 0 });

    expect(qbTariff.andWhere).toHaveBeenCalledWith('t.parent_id = :parentId', {
      parentId: '4100',
    });
  });

  /**
   * El origen leia `take` y `skip` de la peticion y NO los usaba: llamaba a
   * `getTariffsWithSynonyms()` sin pasarlos, asi que cada peticion devolvia los
   * 11,306 aranceles con sus sinonimos — unos 3 MB de JSON para pintar 99
   * capitulos.
   */
  it('aplica limit y offset a la consulta, que el origen ignoraba', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '11306' });

    await servicio.listar({ roots: false, take: 50, skip: 100 });

    expect(qbTariff.limit).toHaveBeenCalledWith(50);
    expect(qbTariff.offset).toHaveBeenCalledWith(100);
  });

  it('devuelve el total junto con la pagina, convertido a numero', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '11306' });

    const resultado = await servicio.listar({ roots: false, take: 100, skip: 0 });

    expect(resultado).toMatchObject({ total: 11306, take: 100, skip: 0 });
  });

  it('devuelve 0 como total cuando el conteo no trae fila', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue(undefined);

    const resultado = await servicio.listar({ roots: false, take: 100, skip: 0 });

    expect(resultado.total).toBe(0);
  });

  it('no consulta sinonimos cuando la pagina viene vacia', async () => {
    const { servicio, qbTariff, synonyms } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '0' });
    qbTariff.getRawMany.mockResolvedValue([]);

    await servicio.listar({ roots: false, take: 100, skip: 0 });

    expect(synonyms.createQueryBuilder).not.toHaveBeenCalled();
  });
});

describe('TariffsService.obtener', () => {
  it('convierte el dai de cadena a numero en el borde de salida', async () => {
    // `numeric` llega del driver `pg` como cadena para no perder exactitud. La
    // conversion ocurre una sola vez, al salir, y el front recibe un numero.
    const { servicio, qbTariff, qbSynonym } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue(filaCafe);
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.obtener('4117');

    expect(resultado.dai).toBe(5);
  });

  it('deja el dai en null cuando la columna viene vacia, sin convertirlo a 0', async () => {
    const { servicio, qbTariff, qbSynonym } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ ...filaCafe, dai: null });
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.obtener('4117');

    expect(resultado.dai).toBeNull();
  });

  /**
   * La etiqueta del nivel vivia repetida en el JavaScript del front
   * (`levelText()`), asi que la API y el front podian discrepar sin que nada
   * fallara. Ahora la publica la API.
   */
  it('publica la etiqueta del nivel junto con el numero', async () => {
    const { servicio, qbTariff, qbSynonym } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ ...filaCafe, level: TariffLevel.Capitulo });
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.obtener('1');

    expect(resultado).toMatchObject({ level: TariffLevel.Capitulo, levelLabel: 'Capitulo' });
  });

  it('adjunta los sinonimos del arancel', async () => {
    const { servicio, qbTariff, qbSynonym } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue(filaCafe);
    qbSynonym.getRawMany.mockResolvedValue([
      { id: '1', tariff_id: '4117', description: 'Cafe molido', is_active: true },
    ]);

    const resultado = await servicio.obtener('4117');

    expect(resultado.synonyms).toEqual([{ id: '1', description: 'Cafe molido', isActive: true }]);
  });

  /**
   * El origen tenia las dos variantes del N+1 en el mismo archivo:
   * `getAllTariffs` consultaba sinonimos POR arancel (11,306 consultas) y
   * `getTariffsWithSynonyms` hacia un LEFT JOIN que multiplicaba filas para
   * reagruparlas en PHP. Esta prueba fija que los sinonimos de toda la pagina se
   * traen en UNA consulta.
   */
  it('trae los sinonimos de varios aranceles con una sola consulta', async () => {
    const { servicio, qbTariff, qbSynonym, synonyms } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue({ n: '2' });
    qbTariff.getRawMany.mockResolvedValue([filaCafe, { ...filaCafe, id: '4118' }]);
    qbSynonym.getRawMany.mockResolvedValue([]);

    await servicio.listar({ roots: false, take: 100, skip: 0 });

    expect(synonyms.createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('lanza 404 cuando el arancel no existe', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawOne.mockResolvedValue(undefined);

    await expect(servicio.obtener('999999')).rejects.toThrow(NotFoundException);
  });
});

describe('TariffsService.buscar', () => {
  it('busca sobre los sinonimos por omision y registra la busqueda con su conteo', async () => {
    const { servicio, qbTariff, qbSynonym, searches } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([{ ...filaCafe, matched_text: 'Cafe molido' }]);
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.buscar(
      { q: 'cafe', scope: SearchScope.Synonyms, take: 50 },
      'usr_1',
    );

    expect(resultado.total).toBe(1);
    expect(searches.registrar).toHaveBeenCalledWith({
      term: 'cafe',
      scope: SearchScope.Synonyms,
      results: 1,
      userId: 'usr_1',
    });
  });

  it('registra la busqueda con 0 resultados, que es el dato que dice que sinonimo falta', async () => {
    const { servicio, qbTariff, searches } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([]);

    await servicio.buscar({ q: 'inexistente', scope: SearchScope.Synonyms, take: 50 }, null);

    expect(searches.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ results: 0, userId: null }),
    );
  });

  /**
   * El patron tiene que ir normalizado igual que la columna indexada. Con el
   * termino sin normalizar la respuesta sigue siendo "correcta" (devuelve
   * menos), pero el indice GIN de trigramas no se usa y la consulta pasa a
   * costar un recorrido completo de la tabla en cada tecleo.
   */
  it('manda el patron LIKE ya normalizado, para que el indice de trigramas se use', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([]);

    await servicio.buscar({ q: 'CRUSTÁCEOS', scope: SearchScope.Description, take: 50 }, null);

    expect(qbTariff.setParameter).toHaveBeenCalledWith('patron', '%crustaceos%');
  });

  it('agrupa por arancel al buscar en sinonimos, para no repetir el arancel por cada coincidencia', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([]);

    await servicio.buscar({ q: 'cafe', scope: SearchScope.Synonyms, take: 50 }, null);

    expect(qbTariff.groupBy).toHaveBeenCalled();
  });

  it('no agrupa al buscar por codigo: no hay join que multiplique filas', async () => {
    const { servicio, qbTariff } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([]);

    await servicio.buscar({ q: '0901', scope: SearchScope.Code, take: 50 }, null);

    expect(qbTariff.groupBy).not.toHaveBeenCalled();
  });

  it('informa sobre que columna hizo coincidencia, para que el front pueda explicar el resultado', async () => {
    const { servicio, qbTariff, qbSynonym } = crearServicio();
    qbTariff.getRawMany.mockResolvedValue([{ ...filaCafe, matched_text: 'Cafe molido' }]);
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.buscar(
      { q: 'cafe', scope: SearchScope.Synonyms, take: 50 },
      null,
    );

    expect(resultado.items[0]).toMatchObject({
      matchedOn: SearchScope.Synonyms,
      matchedText: 'Cafe molido',
    });
  });
});

describe('TariffsService.ruta', () => {
  it('resuelve la cadena de ancestros con un CTE recursivo, en una sola consulta', async () => {
    const { servicio, dataSource, qbSynonym } = crearServicio();
    dataSource.query.mockResolvedValue([
      { ...filaCafe, id: '1', code: '01', level: TariffLevel.Capitulo },
      filaCafe,
    ]);
    qbSynonym.getRawMany.mockResolvedValue([]);

    const resultado = await servicio.ruta('4117');

    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining('WITH RECURSIVE'), [
      '4117',
    ]);
    expect(resultado).toHaveLength(2);
  });

  it('lanza 404 cuando el arancel no existe', async () => {
    const { servicio, dataSource } = crearServicio();
    dataSource.query.mockResolvedValue([]);

    await expect(servicio.ruta('999999')).rejects.toThrow(NotFoundException);
  });
});

describe('TariffsService.agregarSinonimo', () => {
  it('comprueba que el arancel exista y devuelve el sinonimo creado', async () => {
    const { servicio, tariffs, synonyms } = crearServicio();
    synonyms.save.mockResolvedValue({
      id: '9',
      description: 'Cafe molido',
      isActive: true,
    } as unknown as Synonym);

    const resultado = await servicio.agregarSinonimo(
      '4117',
      { description: 'Cafe molido' },
      'usr_1',
    );

    expect(tariffs.exists).toHaveBeenCalledWith({ where: { id: '4117' } });
    expect(resultado).toEqual({ id: '9', description: 'Cafe molido', isActive: true });
  });

  /**
   * El origen validaba la existencia con `is_not_unique[tariffs.id_tariff]`, que
   * devuelve un 400 de VALIDACION para un arancel inexistente: el front lo
   * pintaba como "el campo es invalido" en vez de "ese arancel no existe".
   */
  it('lanza 404 y no un error de validacion cuando el arancel no existe', async () => {
    const { servicio, tariffs } = crearServicio();
    (tariffs.exists as jest.Mock).mockResolvedValue(false);

    await expect(servicio.agregarSinonimo('999999', { description: 'x' }, 'usr_1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('TariffsService.eliminarSinonimo', () => {
  it('borra el sinonimo cuando pertenece al arancel indicado', async () => {
    const { servicio, synonyms } = crearServicio();
    synonyms.findOne.mockResolvedValue({ id: '9', tariffId: '4117' } as unknown as Synonym);

    const resultado = await servicio.eliminarSinonimo('4117', '9');

    expect(synonyms.delete).toHaveBeenCalledWith({ id: '9' });
    expect(resultado).toEqual({ id: '9' });
  });

  /**
   * El criterio incluye `tariffId`: sin el, un sinonimo de OTRO arancel se
   * borraria pasando su id en una ruta ajena.
   */
  it('lanza 404 cuando el sinonimo no pertenece a ese arancel', async () => {
    const { servicio, synonyms } = crearServicio();
    synonyms.findOne.mockResolvedValue(null);

    await expect(servicio.eliminarSinonimo('4117', '9')).rejects.toThrow(NotFoundException);
    expect(synonyms.delete).not.toHaveBeenCalled();
  });
});
