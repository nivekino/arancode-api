import { BadRequestException, ConflictException } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import { In, IsNull } from 'typeorm';
import type { DataSource, EntityManager, Repository, SelectQueryBuilder } from 'typeorm';
import { Synonym } from './entities/synonym.entity';
import { SynonymCleanupBatch } from './entities/synonym-cleanup-batch.entity';
import { SynonymCleanupItem } from './entities/synonym-cleanup-item.entity';
import { Tariff } from './entities/tariff.entity';
import { TariffLevel } from './enums/tariff-level.enum';
import { TariffSynonymCleanupService } from './tariff-synonym-cleanup.service';

/**
 * Bateria de Nivel A de la feature #2 `limpiar_aranceles_que_son_sinonimos`.
 *
 * Los datos los siembra esta misma suite con dobles tipados: no hace falta
 * ninguna base. Lo que NO se puede probar aqui — las 158 filas reales, el tamaño
 * de cada cubo, `ON DELETE CASCADE` y `SET NULL` de verdad, el `FOR UPDATE` —
 * esta declarado como Nivel B en `progress/impl_limpiar_aranceles_que_son_sinonimos.md`
 * y NO se sustituye con un mock que devuelva lo que conviene.
 */

// ---------------------------------------------------------------------------
// Dobles de prueba
// ---------------------------------------------------------------------------

/**
 * Constructor de consultas encadenable, igual que en `tariffs.service.spec.ts`:
 * cada metodo devuelve el mismo objeto y las afirmaciones son sobre las
 * LLAMADAS, nunca sobre el SQL generado — el SQL lo arma TypeORM y probarlo
 * seria probar la libreria.
 */
interface ConstructorConsultaDoble {
  select: jest.Mock;
  addSelect: jest.Mock;
  innerJoin: jest.Mock;
  leftJoin: jest.Mock;
  where: jest.Mock;
  andWhere: jest.Mock;
  orderBy: jest.Mock;
  setLock: jest.Mock;
  setParameter: jest.Mock;
  getRawMany: jest.Mock;
  getCount: jest.Mock;
}

function crearConstructorConsulta(): ConstructorConsultaDoble {
  const qb: Partial<ConstructorConsultaDoble> = {};
  const encadenables = [
    'select',
    'addSelect',
    'innerJoin',
    'leftJoin',
    'where',
    'andWhere',
    'orderBy',
    'setLock',
    'setParameter',
  ] as const;
  for (const metodo of encadenables) {
    qb[metodo] = jest.fn(() => qb as ConstructorConsultaDoble);
  }
  qb.getRawMany = jest.fn().mockResolvedValue([]);
  qb.getCount = jest.fn().mockResolvedValue(0);
  return qb as ConstructorConsultaDoble;
}

interface RepoArancelesDoble {
  createQueryBuilder: jest.Mock;
  find: jest.Mock;
  count: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
  /** La restauracion reinserta con SQL explicito: `insert()` no conserva el id. */
  query: jest.Mock;
}

interface RepoSinonimosDoble {
  find: jest.Mock;
  findOne: jest.Mock;
  exists: jest.Mock;
  create: jest.Mock;
  save: jest.Mock;
  /** Igual que en aranceles: la recreacion va por SQL explicito. */
  query: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
  count: jest.Mock;
}

interface RepoLotesDoble {
  create: jest.Mock;
  save: jest.Mock;
  findOne: jest.Mock;
  update: jest.Mock;
}

interface RepoRenglonesDoble {
  create: jest.Mock;
  save: jest.Mock;
  update: jest.Mock;
  find: jest.Mock;
  count: jest.Mock;
}

/**
 * Vista de un doble como el tipo que espera NestJS.
 *
 * La conversion vive en una funcion generica y no en linea: un
 * `doble as unknown as Repository<Tariff>` suelto es lo que
 * `no-unnecessary-type-assertion` marca y `eslint --fix` BORRA en cuanto el tipo
 * coincide, y el hook `PostToolUse` corre `--fix` en cada guardado
 * (acoplamiento 14 de `.claude/agents/planner.md`).
 */
function comoDependencia<T>(doble: Partial<Record<keyof T, unknown>>): T {
  return doble as unknown as T;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Fila cruda del informe, tal como la entrega el driver `pg`. */
interface FilaInforme {
  id: string;
  code: string;
  description: string;
  dai: string | null;
  external_reference: string | null;
  is_active: boolean;
  created_at: Date;
  parent_id: string;
  parent_code: string;
  parent_description: string;
  own_synonym_count: string;
  own_children_count: string;
  duplicate_on_parent: boolean;
  code_extends_parent: boolean;
}

/** Fila cruda de la revalidacion con bloqueo, con el nivel de su padre. */
interface FilaBloqueada {
  id: string;
  parent_id: string | null;
  code: string;
  description: string;
  dai: string | null;
  external_reference: string | null;
  is_active: boolean;
  level: TariffLevel;
  created_by: string | null;
  parent_level: TariffLevel | null;
}

/** Renglon de respaldo tal como lo guarda el servicio. */
interface RenglonRespaldado {
  batchId: string;
  tariffId: string;
  targetTariffId: string;
  snapshot: {
    tariff: { id: string; code: string; description: string };
    synonyms: { id: string; description: string }[];
    children: { id: string; parentId: string | null }[];
  };
  createdSynonymId: string | null;
}

const ID_CANDIDATO = '8412';
const ID_DESTINO = '8411';
const TERMINO_CANDIDATO = 'CAFE MOLIDO SIN DESCAFEINAR';

function filaInforme(cambios: Partial<FilaInforme> = {}): FilaInforme {
  return {
    id: ID_CANDIDATO,
    code: '0901.21.00.001',
    description: TERMINO_CANDIDATO,
    dai: null,
    external_reference: null,
    is_active: true,
    created_at: new Date('2026-01-15T10:00:00.000Z'),
    parent_id: ID_DESTINO,
    parent_code: '0901.21.00.000',
    parent_description: 'CAFE SIN DESCAFEINAR',
    own_synonym_count: '0',
    own_children_count: '0',
    duplicate_on_parent: false,
    code_extends_parent: false,
    ...cambios,
  };
}

function filaCandidatoBloqueada(cambios: Partial<FilaBloqueada> = {}): FilaBloqueada {
  return {
    id: ID_CANDIDATO,
    parent_id: ID_DESTINO,
    code: '0901.21.00.001',
    description: TERMINO_CANDIDATO,
    dai: null,
    external_reference: null,
    is_active: true,
    level: TariffLevel.ArancelNacional,
    created_by: 'usr_capturista',
    parent_level: TariffLevel.ArancelNacional,
    ...cambios,
  };
}

function filaDestinoBloqueada(cambios: Partial<FilaBloqueada> = {}): FilaBloqueada {
  return {
    id: ID_DESTINO,
    parent_id: '8400',
    code: '0901.21.00.000',
    description: 'CAFE SIN DESCAFEINAR',
    dai: '5.00',
    external_reference: null,
    is_active: true,
    level: TariffLevel.ArancelNacional,
    created_by: 'usr_capturista',
    parent_level: TariffLevel.Arancel,
    ...cambios,
  };
}

interface OpcionesEscenario {
  /** Filas que devuelve la consulta con bloqueo del paso 2. */
  bloqueadas?: FilaBloqueada[];
  /** Sinonimos que ya cuelgan del candidato. */
  sinonimosPropios?: { id: string; tariffId: string; description: string; isActive: boolean }[];
  /** Hijos que ya cuelgan del candidato. */
  hijosPropios?: { id: string; parentId: string }[];
  /** Que terminos ya existen en el arancel destino (la colision del §6.4). */
  yaExisteEnDestino?: string[];
  /** Conteos ANTES y DESPUES, en el orden en que los pide el servicio. */
  arancelesAntes?: number;
  arancelesDespues?: number;
  huerfanosAntes?: number;
  huerfanosDespues?: number;
  sinonimosAntes?: number;
  sinonimosDespues?: number;
  n5n5Antes?: number;
  n5n5Despues?: number;
  /** Filas que informa el DELETE. */
  borradas?: number;
  /**
   * Filas de `synonyms` que siguen VIVAS en la base, por id.
   *
   * Importa en la restauracion: el sinonimo propio que choco con
   * `uq_synonyms_tariff_desc` se BORRO al aplicar, asi que su fila **no** esta
   * aqui y la vuelta atras tiene que recrearla desde el respaldo.
   */
  sinonimosVivos?: { id: string; tariffId: string; description: string; isActive: boolean }[];
  /** Lote ya guardado, para las pruebas de restauracion. */
  lote?: object | null;
  renglonesDelLote?: object[];
}

/**
 * Arma el servicio con todos sus dobles y devuelve tambien un indicador de si la
 * transaccion REVIRTIO: es lo unico que puede afirmar en Nivel A que el `COMMIT`
 * no ocurrio.
 */
function crearEscenario(opciones: OpcionesEscenario = {}) {
  const qb = crearConstructorConsulta();

  const aranceles: RepoArancelesDoble = {
    createQueryBuilder: jest.fn(() => comoDependencia<SelectQueryBuilder<Tariff>>(qb)),
    find: jest.fn().mockResolvedValue(opciones.hijosPropios ?? []),
    count: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: opciones.borradas ?? 1 }),
    query: jest.fn().mockResolvedValue([]),
  };

  /**
   * Que termino vive en que arancel **ahora mismo**.
   *
   * Es un conjunto VIVO y no una lista fija a proposito: `uq_synonyms_tariff_desc`
   * la comprueba PostgreSQL contra el estado del momento, y dentro de una
   * transaccion ese estado incluye lo que los renglones ANTERIORES del mismo lote
   * acaban de escribir. Un doble que solo mirara el estado previo no podria
   * reproducir la colision que el lote se crea a si mismo — que es justo lo que
   * el ensayo del 2026-09-18 contra el catalogo real midio (158 candidatos, 68
   * destinos, 106 filas borradas) y lo que ninguna consulta previa puede ver.
   */
  const clave = (tariffId: string, description: string) =>
    `${tariffId.length}:${tariffId}:${description}`;
  const propios = opciones.sinonimosPropios ?? [];
  const yaExiste = new Set(
    (opciones.yaExisteEnDestino ?? []).map((termino) => clave(ID_DESTINO, termino)),
  );
  const vivos = new Map((opciones.sinonimosVivos ?? []).map((fila) => [fila.id, fila]));
  const sinonimos: RepoSinonimosDoble = {
    // Filtra por arancel, como lo haria la base: con dos candidatos en el mismo
    // lote, devolver la lista entera le daria a los dos las MISMAS filas.
    find: jest.fn((consulta: { where: { tariffId: string } }) =>
      Promise.resolve(propios.filter((fila) => fila.tariffId === consulta.where.tariffId)),
    ),
    // La fila que ya no existe devuelve `null`, como la devolveria PostgreSQL:
    // es lo que distingue "reasignar" de "recrear".
    findOne: jest.fn((consulta: { where: { id: string } }) =>
      Promise.resolve(vivos.get(consulta.where.id) ?? null),
    ),
    exists: jest.fn((consulta: { where: { tariffId: string; description: string } }) =>
      Promise.resolve(yaExiste.has(clave(consulta.where.tariffId, consulta.where.description))),
    ),
    create: jest.fn((fila: object) => fila),
    save: jest.fn((fila: { tariffId: string; description: string }) => {
      yaExiste.add(clave(fila.tariffId, fila.description));
      return Promise.resolve({ ...fila, id: `nuevo-${fila.description}` });
    }),
    query: jest.fn().mockResolvedValue([]),
    update: jest.fn((criterio: { id: string }, cambios: { tariffId?: string }) => {
      const movido = propios.find((fila) => fila.id === criterio.id);
      if (movido !== undefined && cambios.tariffId !== undefined) {
        yaExiste.add(clave(cambios.tariffId, movido.description));
      }
      return Promise.resolve({ affected: 1 });
    }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    count: jest.fn(),
  };

  const lotes: RepoLotesDoble = {
    create: jest.fn((fila: object) => fila),
    save: jest.fn((fila: object) => Promise.resolve(fila)),
    findOne: jest.fn().mockResolvedValue(opciones.lote ?? null),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const guardados: RenglonRespaldado[] = [];
  const renglones: RepoRenglonesDoble = {
    create: jest.fn((fila: RenglonRespaldado) => fila),
    save: jest.fn((filas: RenglonRespaldado[]) => {
      guardados.push(...filas);
      return Promise.resolve(filas);
    }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    find: jest.fn().mockResolvedValue(opciones.renglonesDelLote ?? []),
    count: jest.fn(() => Promise.resolve(guardados.length)),
  };

  // El orden de los conteos es contrato de `contar()`: totales, huerfanos y
  // relaciones n5 -> n5, una vez ANTES y otra DESPUES, las dos dentro de la
  // transaccion (§4.7 del diseño).
  aranceles.count
    .mockResolvedValueOnce(opciones.arancelesAntes ?? 11306)
    .mockResolvedValueOnce(opciones.huerfanosAntes ?? 3)
    .mockResolvedValueOnce(opciones.arancelesDespues ?? 11305)
    .mockResolvedValueOnce(opciones.huerfanosDespues ?? 3);
  sinonimos.count
    .mockResolvedValueOnce(opciones.sinonimosAntes ?? 500)
    .mockResolvedValueOnce(opciones.sinonimosDespues ?? 501);
  qb.getCount
    .mockResolvedValueOnce(opciones.n5n5Antes ?? 158)
    .mockResolvedValueOnce(opciones.n5n5Despues ?? 157);
  qb.getRawMany.mockResolvedValue(
    opciones.bloqueadas ?? [filaCandidatoBloqueada(), filaDestinoBloqueada()],
  );

  const porEntidad = new Map<unknown, object>([
    [Tariff, aranceles],
    [Synonym, sinonimos],
    [SynonymCleanupBatch, lotes],
    [SynonymCleanupItem, renglones],
  ]);
  const manager = comoDependencia<EntityManager>({
    getRepository: jest.fn((entidad: unknown) => porEntidad.get(entidad)),
  });

  const estado = { revirtio: false };
  const transaction = jest.fn(async (rutina: (m: EntityManager) => Promise<unknown>) => {
    try {
      return await rutina(manager);
    } catch (error) {
      estado.revirtio = true;
      throw error;
    }
  });
  const dataSource = comoDependencia<DataSource>({ transaction });

  const logger: jest.Mocked<Pick<LoggerService, 'log' | 'warn' | 'error'>> = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const servicio = new TariffSynonymCleanupService(
    comoDependencia<Repository<Tariff>>(aranceles),
    dataSource,
    comoDependencia<LoggerService>(logger),
  );

  return {
    servicio,
    qb,
    aranceles,
    sinonimos,
    lotes,
    renglones,
    guardados,
    transaction,
    estado,
    logger,
  };
}

/**
 * Lote aprobado de un solo renglon, el caso mecanico del cubo A.
 *
 * Con `dryRun: false` viaja la confirmacion de lo que el ensayo devolvio
 * (feature #7): el escenario por omision no borra ninguna fila de `synonyms` y
 * retira un arancel. Con `dryRun: true` el campo NO viaja: pedir el ensayo no
 * confirma nada, y el contrato lo prohibe ahi.
 */
function loteDeUno(
  dryRun = false,
  confirmado: { synonymRowsToDelete: number; tariffsToRemove: number } = {
    synonymRowsToDelete: 0,
    tariffsToRemove: 1,
  },
) {
  const items = [{ tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO }];
  return dryRun ? { items, dryRun } : { items, dryRun, confirmed: confirmado };
}

// ---------------------------------------------------------------------------
// Criterio 1 - El informe
// ---------------------------------------------------------------------------

describe('TariffSynonymCleanupService.informe', () => {
  it('el informe lista cada candidato con su padre, su codigo y su descripcion', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme()]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.items[0]).toMatchObject({
      id: ID_CANDIDATO,
      code: '0901.21.00.001',
      description: TERMINO_CANDIDATO,
      parentId: ID_DESTINO,
      parentCode: '0901.21.00.000',
      parentDescription: 'CAFE SIN DESCAFEINAR',
    });
  });

  /**
   * El criterio 1 dice "sin modificar nada", y esa promesa es lo unico que
   * permite ejecutar el informe contra la base real sin respaldo previo. Se
   * afirma sobre los dobles: ni transaccion, ni save, ni update, ni delete.
   */
  it('el informe no escribe nada: no abre transaccion ni llama a save, update o delete', async () => {
    const { servicio, qb, transaction, aranceles, sinonimos } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme()]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.items).toHaveLength(1);
    expect(transaction).not.toHaveBeenCalled();
    expect(aranceles.update).not.toHaveBeenCalled();
    expect(aranceles.delete).not.toHaveBeenCalled();
    expect(sinonimos.save).not.toHaveBeenCalled();
    expect(sinonimos.update).not.toHaveBeenCalled();
    expect(sinonimos.delete).not.toHaveBeenCalled();
  });

  /**
   * Un candidato con DAI capturado probablemente NO es un texto de sinonimo: es
   * un arancel legitimo mal colgado. El cubo C lo separa para que se decida caso
   * por caso, y la decision del usuario (P6) lo deja FUERA del alcance de esta
   * operacion.
   */
  it('el informe clasifica en el cubo C al candidato que trae DAI capturado', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme({ dai: '12.50' })]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.items[0]).toMatchObject({ bucket: 'C', dai: 12.5 });
  });

  /**
   * `uq_synonyms_tariff_desc` es UNIQUE (tariff_id, description) sobre la
   * descripcion CRUDA. Anticipar la colision en el informe es lo que evita que
   * la transaccion muera con un 23505 a la mitad del lote (§6.4).
   */
  it('el informe marca la colision cuando el destino ya tiene ese mismo termino', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme({ duplicate_on_parent: true })]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.items[0]).toMatchObject({ duplicateOnParent: true, bucket: 'D' });
    expect(informe.summary.withCollision).toBe(1);
  });

  /**
   * D11: cual es el arancel real es una decision de NEGOCIO. El informe sugiere
   * el padre y nada mas; quien decide es la persona que firma la lista aprobada.
   */
  it('el informe sugiere el padre como arancel real sin decidir por el usuario', async () => {
    const { servicio, qb, transaction } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme()]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.items[0]?.suggestedTargetId).toBe(ID_DESTINO);
    expect(transaction).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Criterio 2 - Transaccional y reversible
// ---------------------------------------------------------------------------

describe('TariffSynonymCleanupService.aplicar', () => {
  it('la limpieza corre dentro de una sola transaccion', async () => {
    const { servicio, transaction } = crearEscenario();

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.applied).toBe(1);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  /**
   * Un lote es todo o nada. Aplicar "los buenos" y reportar "los malos" deja a la
   * persona que firmo el informe sin saber que quedo aplicado.
   */
  it('si un renglon del lote ya no es candidato, no se aplica ninguno', async () => {
    const { servicio, aranceles } = crearEscenario({
      // El segundo renglon apunta a un arancel que ya no esta en la base.
      bloqueadas: [filaCandidatoBloqueada(), filaDestinoBloqueada()],
    });

    const lote = {
      items: [
        { tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO },
        { tariffId: '9999', targetTariffId: ID_DESTINO },
      ],
      dryRun: false,
    };

    await expect(servicio.aplicar(lote, 'usr_admin')).rejects.toBeInstanceOf(BadRequestException);
    expect(aranceles.delete).not.toHaveBeenCalled();
  });

  it('cada fila aplicada queda respaldada con su arancel, sus sinonimos y sus hijos antes de borrarse', async () => {
    const { servicio, renglones, aranceles, guardados } = crearEscenario({
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: 'CAFE EN POLVO', isActive: true },
      ],
      hijosPropios: [{ id: '8500', parentId: ID_CANDIDATO }],
    });

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.batchId).toHaveLength(36);
    expect(guardados[0]).toMatchObject({
      tariffId: ID_CANDIDATO,
      targetTariffId: ID_DESTINO,
      snapshot: {
        tariff: { code: '0901.21.00.001', description: TERMINO_CANDIDATO },
        synonyms: [{ id: '9001', description: 'CAFE EN POLVO' }],
        children: [{ id: '8500', parentId: ID_CANDIDATO }],
      },
    });
    // El respaldo se escribe ANTES de tocar nada: si se escribiera despues,
    // existiria la ventana en la que el cambio se aplico y el respaldo no.
    expect(renglones.save.mock.invocationCallOrder[0]).toBeLessThan(
      aranceles.delete.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  /**
   * El ensayo general: se ejecutan los nueve pasos y la transaccion revierte a
   * proposito. Es el modo con el que se corre la primera vez contra la base real,
   * siempre.
   */
  it('con dryRun la transaccion revierte y devuelve los conteos que habria dejado', async () => {
    const { servicio, estado } = crearEscenario();

    const resultado = await servicio.aplicar(loteDeUno(true), 'usr_admin');

    expect(resultado).toMatchObject({
      dryRun: true,
      applied: 1,
      counts: {
        before: { tariffs: 11306, synonyms: 500, levelFiveOnLevelFive: 158 },
        after: { tariffs: 11305, synonyms: 501, levelFiveOnLevelFive: 157 },
      },
    });
    expect(estado.revirtio).toBe(true);
  });

  /**
   * Acoplamiento 13: en TypeORM 1.x un `delete` con criterio vacio LANZA. El
   * criterio se arma en runtime a partir de la lista aprobada, asi que la lista
   * vacia se rechaza con un 400 de negocio ANTES de llegar ahi — no con un 500.
   */
  it('un lote vacio se rechaza con 400 antes de llegar al criterio de TypeORM', async () => {
    const { servicio, transaction } = crearEscenario();

    await expect(
      servicio.aplicar({ items: [], dryRun: false }, 'usr_admin'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Criterio 3 - Ningun sinonimo se pierde, ningun arancel legitimo se borra
  // -------------------------------------------------------------------------

  it('los sinonimos propios del candidato se reasignan al arancel real antes de borrarlo', async () => {
    const { servicio, sinonimos } = crearEscenario({
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: 'CAFE EN POLVO', isActive: true },
      ],
    });

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.reassignedSynonyms).toBe(1);
    expect(sinonimos.update).toHaveBeenCalledWith({ id: '9001' }, { tariffId: ID_DESTINO });
  });

  it('la descripcion del candidato queda como sinonimo del arancel real', async () => {
    const { servicio, sinonimos } = crearEscenario();

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.createdSynonyms).toBe(1);
    expect(sinonimos.save).toHaveBeenCalledWith(
      expect.objectContaining({
        tariffId: ID_DESTINO,
        description: TERMINO_CANDIDATO,
        // P4: el sinonimo HEREDA `is_active` del candidato. P5: `created_by` es
        // el administrador que aplica; el valor original queda en el snapshot.
        isActive: true,
        createdBy: 'usr_admin',
      }),
    );
  });

  it('un termino que ya existe en el destino se reporta como omitido por duplicado y no se pierde', async () => {
    const { servicio, sinonimos } = crearEscenario({
      yaExisteEnDestino: [TERMINO_CANDIDATO],
      sinonimosDespues: 500,
    });

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    // El termino NO se pierde: ya vive en el destino. Lo que no se hace es
    // insertarlo dos veces, y la omision se cuenta en vez de callarse.
    expect(resultado).toMatchObject({ applied: 1, skippedDuplicateTerms: 1, createdSynonyms: 0 });
    expect(sinonimos.save).not.toHaveBeenCalled();
  });

  it('los hijos propios del candidato se recuelgan del arancel real y ninguno queda huerfano', async () => {
    const { servicio, aranceles } = crearEscenario({
      hijosPropios: [{ id: '8500', parentId: ID_CANDIDATO }],
    });

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    // `fk_tariffs_parent` es ON DELETE SET NULL: sin este UPDATE previo los hijos
    // quedarian con parent_id NULL, visibles pero desgajados del arbol.
    expect(resultado.reassignedChildren).toBe(1);
    expect(aranceles.update).toHaveBeenCalledWith(
      { parentId: ID_CANDIDATO },
      { parentId: ID_DESTINO },
    );
    // El invariante se comprueba DENTRO de la transaccion: el numero de
    // aranceles sin padre no cambia.
    expect(aranceles.count).toHaveBeenCalledWith({ where: { parentId: IsNull() } });
  });

  it('solo se borran los ids aprobados, con criterio explicito y no vacio', async () => {
    const { servicio, aranceles } = crearEscenario();

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.applied).toBe(1);
    expect(aranceles.delete).toHaveBeenCalledWith({ id: In([ID_CANDIDATO]) });
  });

  /**
   * La revalidacion ocurre DENTRO de la transaccion y con bloqueo: la persona
   * decide cual, el codigo verifica que siga siendo verdad.
   */
  it('un arancel que no es relacion nivel 5 a nivel 5 se rechaza sin borrar nada', async () => {
    const { servicio, aranceles } = crearEscenario({
      bloqueadas: [
        filaCandidatoBloqueada({ parent_level: TariffLevel.Arancel }),
        filaDestinoBloqueada(),
      ],
    });

    await expect(servicio.aplicar(loteDeUno(), 'usr_admin')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(aranceles.delete).not.toHaveBeenCalled();
  });

  /**
   * `suggestedTargetId` es el padre actual, y en los datos hay cadenas nivel 5 ->
   * nivel 5 -> nivel 5: padre e hijo pueden salir LOS DOS en el informe y
   * aprobarse juntos. Si el destino tambien se borra, el `ON DELETE CASCADE` se
   * lleva los sinonimos recien movidos. Se rechaza en la revalidacion, con su
   * motivo de negocio, en vez de morir despues por descuadre de invariantes.
   */
  it('un destino que es a su vez candidato del mismo lote se rechaza con 400', async () => {
    const { servicio, aranceles } = crearEscenario({
      bloqueadas: [
        filaCandidatoBloqueada(),
        // El 8411 es destino del primer renglon Y candidato del segundo.
        filaDestinoBloqueada({
          dai: null,
          parent_id: '8410',
          parent_level: TariffLevel.ArancelNacional,
        }),
        filaDestinoBloqueada({ id: '8410', dai: null, parent_id: '8400' }),
      ],
    });

    const lote = {
      items: [
        { tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO },
        { tariffId: ID_DESTINO, targetTariffId: '8410' },
      ],
      dryRun: false,
    };

    await expect(servicio.aplicar(lote, 'usr_admin')).rejects.toThrow(
      /candidato de este mismo lote/,
    );
    expect(aranceles.delete).not.toHaveBeenCalled();
  });

  it('si el conteo posterior no cuadra, la transaccion no se confirma', async () => {
    // El total de aranceles no bajo en el numero de renglones aplicados: algo
    // borro de mas o de menos.
    const { servicio, estado } = crearEscenario({ arancelesDespues: 11306 });

    await expect(servicio.aplicar(loteDeUno(), 'usr_admin')).rejects.toThrow(/conteo/i);
    expect(estado.revirtio).toBe(true);
  });

  /**
   * `fk_synonyms_tariff` es ON DELETE CASCADE: si el DELETE del arancel ocurriera
   * antes de reasignar sus sinonimos, esos terminos desaparecerian EN SILENCIO y
   * el lote terminaria en verde. El orden de las llamadas es la unica forma de
   * fijarlo en Nivel A.
   */
  it('el borrado del arancel ocurre despues de reasignar sus sinonimos, nunca antes', async () => {
    const { servicio, sinonimos, aranceles } = crearEscenario({
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: 'CAFE EN POLVO', isActive: true },
      ],
    });

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    expect(resultado.reassignedSynonyms).toBe(1);
    expect(sinonimos.update.mock.invocationCallOrder[0]).toBeLessThan(
      aranceles.delete.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('un sinonimo propio que choca con uno del destino se omite, se reporta y no aborta el lote', async () => {
    const { servicio, sinonimos } = crearEscenario({
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: 'CAFE EN POLVO', isActive: true },
      ],
      yaExisteEnDestino: ['CAFE EN POLVO'],
      sinonimosDespues: 500,
    });

    // Se firmo lo que el ensayo devuelve para ESTE escenario: una fila de
    // sinonimo borrada por duplicado y un arancel retirado.
    const resultado = await servicio.aplicar(
      loteDeUno(false, { synonymRowsToDelete: 1, tariffsToRemove: 1 }),
      'usr_admin',
    );

    // El lote SIGUE adelante y la omision queda contada: abortar 158 renglones
    // por una repeticion seria castigar a quien reviso el informe.
    expect(resultado).toMatchObject({
      applied: 1,
      skippedDuplicateSynonyms: 1,
      reassignedSynonyms: 0,
    });
    expect(sinonimos.delete).toHaveBeenCalledWith({ id: '9001' });
  });
});

// ---------------------------------------------------------------------------
// Criterio 2 - Restauracion
// ---------------------------------------------------------------------------

describe('TariffSynonymCleanupService.restaurar', () => {
  const loteAplicado = {
    id: 'lote-1',
    appliedBy: 'usr_admin',
    restoredAt: null,
    items: 1,
    counts: {
      before: { tariffs: 11306, synonyms: 500, orphanTariffs: 3, levelFiveOnLevelFive: 158 },
      after: { tariffs: 11305, synonyms: 501, orphanTariffs: 3, levelFiveOnLevelFive: 157 },
    },
  };

  const renglonDelLote = {
    id: '1',
    batchId: 'lote-1',
    tariffId: ID_CANDIDATO,
    targetTariffId: ID_DESTINO,
    createdSynonymId: '9100',
    snapshot: {
      tariff: {
        id: ID_CANDIDATO,
        parentId: ID_DESTINO,
        code: '0901.21.00.001',
        description: TERMINO_CANDIDATO,
        dai: null,
        externalReference: null,
        level: TariffLevel.ArancelNacional,
        isActive: true,
        createdBy: 'usr_capturista',
      },
      synonyms: [
        { id: '9001', description: 'CAFE EN POLVO', isActive: true, createdBy: 'usr_capturista' },
      ],
      children: [{ id: '8500', parentId: ID_CANDIDATO }],
    },
  };

  /** El sinonimo que la limpieza inserto en el destino, tal como quedo en la base. */
  const sinonimoCreado = {
    id: '9100',
    tariffId: ID_DESTINO,
    description: TERMINO_CANDIDATO,
    isActive: true,
  };

  /** El sinonimo propio, REASIGNADO al destino: sigue vivo, solo cambio de arancel. */
  const sinonimoPropioVivo = {
    id: '9001',
    tariffId: ID_DESTINO,
    description: 'CAFE EN POLVO',
    isActive: true,
  };

  it('restaurar un lote reinserta el arancel con su id original y devuelve sus hijos a su padre anterior', async () => {
    const { servicio, aranceles } = crearEscenario({
      lote: loteAplicado,
      renglonesDelLote: [renglonDelLote],
      sinonimosVivos: [sinonimoCreado, sinonimoPropioVivo],
    });

    const resultado = await servicio.restaurar('lote-1');

    expect(resultado).toMatchObject({ batchId: 'lote-1', restoredTariffs: 1, restoredChildren: 1 });
    // El id ORIGINAL, no uno nuevo, y por SQL EXPLICITO: `insert()` descarta el
    // id sobre una columna generada y la secuencia asigna otro — medido contra
    // PostgreSQL real, ver docs/verifications.md seccion 5. Esta prueba fija que
    // el id viaja como parametro; que el motor lo respete lo prueba B-C3.
    expect(aranceles.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO tariffs'),
      expect.arrayContaining([ID_CANDIDATO, '0901.21.00.001']),
    );
    expect(aranceles.update).toHaveBeenCalledWith({ id: '8500' }, { parentId: ID_CANDIDATO });
  });

  it('restaurar un lote ya restaurado no vuelve a tocar la base', async () => {
    const { servicio, aranceles } = crearEscenario({
      lote: { ...loteAplicado, restoredAt: new Date('2026-09-17T12:00:00.000Z') },
      renglonesDelLote: [renglonDelLote],
      sinonimosVivos: [sinonimoCreado, sinonimoPropioVivo],
    });

    await expect(servicio.restaurar('lote-1')).rejects.toBeInstanceOf(ConflictException);
    expect(aranceles.query).not.toHaveBeenCalled();
    expect(aranceles.update).not.toHaveBeenCalled();
  });

  /**
   * El camino que se perdia en silencio: el sinonimo propio que choco con
   * `uq_synonyms_tariff_desc` se **borro** al aplicar, asi que su fila ya no
   * existe y un `update` sobre ella afecta 0 filas. La vuelta atras tiene que
   * RECREARLA desde el respaldo, o el criterio 2 no se cumple.
   */
  it('restaurar un lote con un sinonimo borrado por colision lo recrea y los conteos vuelven a counts.before', async () => {
    const { servicio, sinonimos } = crearEscenario({
      lote: loteAplicado,
      renglonesDelLote: [renglonDelLote],
      // El 9001 NO esta: se borro al aplicar. Solo sigue vivo el termino creado.
      sinonimosVivos: [sinonimoCreado],
    });

    const resultado = await servicio.restaurar('lote-1');

    expect(resultado).toMatchObject({
      recreatedSynonyms: 1,
      reassignedSynonyms: 0,
      restoredSynonyms: 1,
      counts: loteAplicado.counts.before,
    });
    // Con su id ORIGINAL, su descripcion, su estado y su autor: la misma fila, no
    // una parecida.
    expect(sinonimos.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO synonyms'), [
      '9001',
      ID_CANDIDATO,
      'CAFE EN POLVO',
      true,
      'usr_capturista',
    ]);
  });

  /**
   * La guarda que a la restauracion le faltaba, espejo de la del paso 9 de
   * `aplicar()`: si los conteos no vuelven a `counts.before`, no hay COMMIT.
   */
  it('si la restauracion no devuelve los conteos al estado anterior, la transaccion no se confirma', async () => {
    const { servicio, estado } = crearEscenario({
      lote: loteAplicado,
      renglonesDelLote: [renglonDelLote],
      sinonimosVivos: [sinonimoCreado, sinonimoPropioVivo],
      // Falta un sinonimo frente a los 500 de `counts.before`.
      sinonimosAntes: 499,
    });

    await expect(servicio.restaurar('lote-1')).rejects.toThrow(/restauracion/i);
    expect(estado.revirtio).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Guardas de forma: lo que el informe NO debe traer
// ---------------------------------------------------------------------------

describe('TariffSynonymCleanupService - conteos del informe', () => {
  it('el resumen cuenta los candidatos con sinonimos propios, hijos propios y DAI capturado', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([
      filaInforme({ own_synonym_count: '2' }),
      filaInforme({ id: '8413', own_children_count: '1' }),
      filaInforme({ id: '8414', dai: '7.00' }),
      filaInforme({ id: '8415' }),
    ]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.summary).toMatchObject({
      total: 4,
      withOwnSynonyms: 1,
      withOwnChildren: 1,
      withCapturedDai: 1,
      byBucket: { A: 1, B: 2, C: 1, D: 0 },
    });
  });

  it('el informe filtra por cubo y pagina sobre el conjunto ya clasificado', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([
      filaInforme({ id: '8412', dai: '7.00' }),
      filaInforme({ id: '8413' }),
      filaInforme({ id: '8414' }),
    ]);

    const informe = await servicio.informe({ take: 1, skip: 1, bucket: 'A' });

    expect(informe).toMatchObject({ total: 2, take: 1, skip: 1 });
    expect(informe.items).toHaveLength(1);
    expect(informe.items[0]?.id).toBe('8414');
  });

  it('la consulta del informe se limita a las relaciones de nivel 5 a nivel 5', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme()]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.summary.total).toBe(1);
    expect(qb.where).toHaveBeenCalledWith('h.level = :nivel AND p.level = :nivel', {
      nivel: TariffLevel.ArancelNacional,
    });
  });

  it('no expone el identificador de quien capturo el arancel en el informe', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme()]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    // La entidad no sale por la API: el DTO enumera lo que SALE. `created_by` es
    // el id de una persona y no aporta nada a la decision de negocio.
    expect(informe.items[0]).not.toHaveProperty('createdBy');
  });

  it('registra el lote en la bitacora sin volcar descripciones ni respaldos', async () => {
    const { servicio, logger } = crearEscenario();

    const resultado = await servicio.aplicar(loteDeUno(), 'usr_admin');

    // Acoplamiento 19: Winston escribe a archivo rotado, lo logueado QUEDA en
    // disco. Se registran el id del lote y los conteos, nunca el catalogo.
    expect(resultado.applied).toBe(1);
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain(TERMINO_CANDIDATO);
  });

  /**
   * P6, decidido por el usuario el 2026-09-17: los candidatos con DAI capturado
   * **se excluyen del alcance** de esta feature. El informe los reporta aparte
   * con su motivo, y si alguien los cuela en la lista aprobada el servicio los
   * rechaza: recolgar un arancel mal ubicado es otro problema.
   */
  it('un candidato con DAI capturado queda fuera del alcance y se rechaza al aplicar', async () => {
    const { servicio, aranceles, qb } = crearEscenario({
      bloqueadas: [filaCandidatoBloqueada({ dai: '12.50' }), filaDestinoBloqueada()],
    });
    qb.getRawMany.mockResolvedValue([
      filaCandidatoBloqueada({ dai: '12.50' }),
      filaDestinoBloqueada(),
    ]);

    await expect(servicio.aplicar(loteDeUno(), 'usr_admin')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(aranceles.delete).not.toHaveBeenCalled();
  });

  it('el informe reporta aparte los candidatos que quedan fuera del alcance, con su motivo', async () => {
    const { servicio, qb } = crearEscenario();
    qb.getRawMany.mockResolvedValue([filaInforme({ dai: '12.50' }), filaInforme({ id: '8413' })]);

    const informe = await servicio.informe({ take: 200, skip: 0 });

    expect(informe.summary.outOfScope).toBe(1);
    expect(informe.items[0]?.outOfScope).toBe(true);
    expect(informe.items[0]?.outOfScopeReason).toContain('DAI');
    expect(informe.items[1]).toMatchObject({ outOfScope: false, outOfScopeReason: null });
  });

  it('sin respaldo escrito para el lote, la transaccion no se confirma', async () => {
    const { servicio, renglones, estado } = crearEscenario();
    renglones.count.mockResolvedValue(0);

    // El respaldo y el cambio viven en la misma transaccion: o existen los dos, o
    // no existe ninguno. Un lote sin renglones de respaldo seria un borrado sin
    // vuelta atras.
    await expect(servicio.aplicar(loteDeUno(), 'usr_admin')).rejects.toThrow(/respaldo/i);
    expect(estado.revirtio).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Feature #7 - El dryRun es lo que se firma
//
// El ensayo del 2026-09-18 contra una copia del catalogo real (11,306 aranceles)
// midio que el informe NO puede anticipar cuantas filas de `synonyms` se
// borraran: aislado, un candidato produce 0 colisiones; los 158 juntos producen
// 106. Hay 68 destinos para 158 candidatos y hasta 13 candidatos apuntando al
// mismo destino, asi que LAS COLISIONES LAS CREA EL PROPIO LOTE al avanzar. El
// enfoque anterior —una subconsulta sobre el estado previo— reportaba 0 mientras
// se borraban 106, y se revirtio: un numero que miente en la firma de una
// operacion destructiva es peor que no tener el campo.
//
// Lo que queda es hacer cumplir por codigo lo que de otro modo seria un
// procedimiento escrito que alguien se salta: el `dryRun` es lo que se firma.
// ---------------------------------------------------------------------------

describe('TariffSynonymCleanupService - el dryRun es lo que se firma', () => {
  const ID_CANDIDATO_2 = '8413';
  const TERMINO_COMPARTIDO = 'CAFE EN GRANO';

  /**
   * Criterio 2. Dos candidatos, un solo destino y el MISMO termino colgando de
   * cada uno. En el estado previo el destino no tiene ninguno de los dos, asi que
   * cualquier consulta sobre ese estado contaria 0 filas por borrar. El primer
   * renglon mueve su sinonimo al destino; el segundo choca contra lo que el
   * primero acaba de poner y su fila se BORRA.
   *
   * Es el mecanismo exacto que el ensayo midio, reducido a su minima expresion:
   * por eso `apply` con `dryRun: true` es la unica fuente del numero.
   */
  it('el ensayo reporta las colisiones que crea el propio lote al avanzar, que ninguna consulta sobre el estado previo puede ver', async () => {
    const { servicio, estado } = crearEscenario({
      bloqueadas: [
        filaCandidatoBloqueada(),
        filaCandidatoBloqueada({
          id: ID_CANDIDATO_2,
          code: '0901.21.00.002',
          description: 'CAFE TOSTADO ENTERO',
        }),
        filaDestinoBloqueada(),
      ],
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: TERMINO_COMPARTIDO, isActive: true },
        { id: '9002', tariffId: ID_CANDIDATO_2, description: TERMINO_COMPARTIDO, isActive: true },
      ],
      // El destino NO tiene ninguno de los dos terminos antes de empezar: ese es
      // el punto. La colision no existe hasta que el lote la crea.
      yaExisteEnDestino: [],
      borradas: 2,
      arancelesDespues: 11304,
      // 500 + 2 terminos creados - 1 fila borrada por duplicado.
      sinonimosDespues: 501,
      n5n5Despues: 156,
    });

    const ensayo = await servicio.aplicar(
      {
        items: [
          { tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO },
          { tariffId: ID_CANDIDATO_2, targetTariffId: ID_DESTINO },
        ],
        dryRun: true,
      },
      'usr_admin',
    );

    expect(ensayo.skippedDuplicateSynonyms).toBe(1);
    expect(ensayo.reassignedSynonyms).toBe(1);
    expect(estado.revirtio).toBe(true);
  });

  /**
   * Criterio 3, el corazon de la feature. Lo confirmado se compara con lo que la
   * transaccion MIDIO, y el descuadre se lanza todavia dentro de ella: no hay
   * `COMMIT`. Un `ConflictException` es lo coherente con el resto del servicio
   * (`restaurar` ya responde 409 ante un lote ya restaurado).
   *
   * El mensaje dice que se esperaba y que se encontro, y solo con numeros:
   * ninguna descripcion del catalogo ni ningun id sale en el.
   */
  it('si lo confirmado no coincide con lo que la transaccion encuentra, el lote se rechaza y no se confirma', async () => {
    const { servicio, estado, aranceles } = crearEscenario({
      sinonimosPropios: [
        { id: '9001', tariffId: ID_CANDIDATO, description: 'CAFE EN POLVO', isActive: true },
      ],
      yaExisteEnDestino: ['CAFE EN POLVO'],
      // 500 + 1 termino creado - 1 fila borrada por duplicado.
      sinonimosDespues: 500,
    });

    // Se firmo "no se borra ninguna fila de sinonimo" y la operacion encuentra 1.
    await expect(
      servicio.aplicar(
        {
          items: [{ tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO }],
          dryRun: false,
          confirmed: { synonymRowsToDelete: 0, tariffsToRemove: 1 },
        },
        'usr_admin',
      ),
    ).rejects.toThrow(ConflictException);
    expect(estado.revirtio).toBe(true);
    expect(aranceles.update).not.toHaveBeenCalled();
  });

  /**
   * Criterio 3, la otra mitad: el servidor no confia en que el contrato haya
   * filtrado. Que `confirmed` sea obligatorio en el esquema de zod es la primera
   * puerta; esta es la segunda, y es la que sostiene la promesa aunque alguien
   * llame al servicio por otro camino.
   */
  it('apply con dryRun false y sin confirmacion no escribe: el servidor la exige aunque el contrato no la filtre', async () => {
    const { servicio, estado } = crearEscenario();

    // A proposito SIN `confirmed`, que es justo lo que el pipe habria filtrado.
    await expect(
      servicio.aplicar(
        { items: [{ tariffId: ID_CANDIDATO, targetTariffId: ID_DESTINO }], dryRun: false },
        'usr_admin',
      ),
    ).rejects.toThrow(ConflictException);
    expect(estado.revirtio).toBe(true);
  });
});
