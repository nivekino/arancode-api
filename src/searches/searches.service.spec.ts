import type { Repository, SelectQueryBuilder } from 'typeorm';
import type { Search } from './entities/search.entity';
import { SearchScope } from './search-scope.enum';
import { SearchesService } from './searches.service';

/**
 * Solo los metodos que este spec usa, y `create` declarado a mano.
 *
 * `jest.Mocked<Pick<Repository<Search>, 'create'>>` no compila: `create` tiene
 * tres sobrecargas (sin argumentos, con un objeto, con un arreglo) y
 * `jest.Mocked` no puede reproducir una firma sobrecargada. Se declara la unica
 * forma que aqui se invoca.
 */
type RepositorioMock = jest.Mocked<
  Pick<Repository<Search>, 'save' | 'createQueryBuilder' | 'query'>
> & { create: jest.Mock<Search, [Partial<Search>]> };

/**
 * Constructor de consultas encadenable.
 *
 * Cada metodo devuelve el mismo objeto, que es lo que hace posible probar la
 * consulta sin una base real: se afirma sobre las LLAMADAS (que se agrupo por
 * `term`, que se filtro por `results = 0`) y no sobre el SQL generado, que es
 * detalle de TypeORM.
 */
function crearQueryBuilder(filas: unknown[]) {
  const qb: Record<string, jest.Mock> = {};
  for (const metodo of [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'groupBy',
    'orderBy',
    'addOrderBy',
    'limit',
  ]) {
    qb[metodo] = jest.fn(() => qb);
  }
  qb.getRawMany = jest.fn().mockResolvedValue(filas);
  return qb as unknown as SelectQueryBuilder<Search> & Record<string, jest.Mock>;
}

describe('SearchesService', () => {
  let repo: RepositorioMock;
  let servicio: SearchesService;

  beforeEach(() => {
    repo = {
      save: jest.fn().mockResolvedValue({}),
      create: jest.fn((d: Partial<Search>) => d as Search),
      createQueryBuilder: jest.fn(),
      query: jest.fn(),
    };
    servicio = new SearchesService(repo as unknown as Repository<Search>);
  });

  describe('registrar', () => {
    it('guarda el termino, el alcance, el numero de resultados y el usuario', async () => {
      await servicio.registrar({
        term: 'cafe molido',
        scope: SearchScope.Synonyms,
        results: 3,
        userId: 'usr_1',
      });

      expect(repo.save).toHaveBeenCalledWith({
        term: 'cafe molido',
        scope: SearchScope.Synonyms,
        results: 3,
        userId: 'usr_1',
      });
    });

    /**
     * `results` no existia en el esquema del origen: la bitacora guardaba el
     * termino y nada mas, asi que era imposible saber cuales busquedas no
     * encontraron nada — que es justo el dato que dice que sinonimo falta
     * capturar.
     */
    it('guarda un 0 en resultados cuando la busqueda no encontro nada', async () => {
      await servicio.registrar({
        term: 'termino inexistente',
        scope: SearchScope.Code,
        results: 0,
        userId: null,
      });

      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ results: 0 }));
    });

    it('acepta un usuario nulo, para que la bitacora sobreviva a la baja de un usuario', async () => {
      await servicio.registrar({
        term: 'x',
        scope: SearchScope.Description,
        results: 1,
        userId: null,
      });

      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
    });
  });

  describe('sinResultados', () => {
    it('devuelve los terminos con su frecuencia, convertida a numero', async () => {
      // `COUNT(*)` llega del driver como cadena: si no se convierte, el front
      // recibe "12" y una grafica que ordene por ese campo ordena como texto.
      const qb = crearQueryBuilder([{ term: 'cafe', veces: '12', ultimos: '0' }]);
      repo.createQueryBuilder.mockReturnValue(qb);

      const resultado = await servicio.sinResultados(20);

      expect(resultado).toEqual([{ term: 'cafe', veces: 12, ultimosResultados: 0 }]);
    });

    it('filtra por resultados en cero, que es lo que define un sinonimo faltante', async () => {
      const qb = crearQueryBuilder([]);
      repo.createQueryBuilder.mockReturnValue(qb);

      await servicio.sinResultados(20);

      expect(qb.where).toHaveBeenCalledWith('s.results = 0');
    });

    it('aplica el limite que recibe', async () => {
      const qb = crearQueryBuilder([]);
      repo.createQueryBuilder.mockReturnValue(qb);

      await servicio.sinResultados(5);

      expect(qb.limit).toHaveBeenCalledWith(5);
    });
  });

  describe('masBuscados', () => {
    it('no filtra por resultados: cuenta las busquedas con y sin exito', async () => {
      const qb = crearQueryBuilder([{ term: 'cafe', veces: '30', ultimos: '4' }]);
      repo.createQueryBuilder.mockReturnValue(qb);

      const resultado = await servicio.masBuscados(10);

      expect(qb.where).not.toHaveBeenCalled();
      expect(resultado[0]?.ultimosResultados).toBe(4);
    });
  });

  describe('porDia', () => {
    /**
     * `generate_series` rellena los dias sin busquedas con 0. Sin eso, la
     * grafica une dos puntos separados por una semana como si fueran
     * consecutivos: la linea miente sobre la tendencia.
     */
    it('devuelve la serie con los dias vacios incluidos y los conteos como numero', async () => {
      repo.query.mockResolvedValue([
        { dia: '2026-09-08', total: 0, sin_resultados: 0 },
        { dia: '2026-09-09', total: 5, sin_resultados: 2 },
      ]);

      const resultado = await servicio.porDia(2);

      expect(resultado).toEqual([
        { dia: '2026-09-08', total: 0, sinResultados: 0 },
        { dia: '2026-09-09', total: 5, sinResultados: 2 },
      ]);
    });

    it('pasa el numero de dias como parametro de la consulta, no interpolado en el SQL', async () => {
      repo.query.mockResolvedValue([]);

      await servicio.porDia(30);

      expect(repo.query).toHaveBeenCalledWith(expect.stringContaining('generate_series'), [30]);
    });
  });
});
