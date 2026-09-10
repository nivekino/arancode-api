import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Search } from './entities/search.entity';
import { SearchScope } from './search-scope.enum';

/** Lo que se registra de una busqueda. */
export interface RegistroBusqueda {
  term: string;
  scope: SearchScope;
  results: number;
  userId: string | null;
}

/** Termino agregado con su frecuencia. Es la vista util de la bitacora. */
export interface TerminoFrecuente {
  term: string;
  veces: number;
  /** Resultados de la ultima vez que se busco. 0 = nadie encontro nada. */
  ultimosResultados: number;
}

/**
 * Bitacora de busquedas. Porta `SearchesController::search` y `SearchesModel`.
 *
 * En el origen el endpoint `POST /api/tariffs/search` **solo guardaba** el
 * termino: la busqueda de verdad la hacia el navegador sobre los 11,306
 * aranceles que ya tenia cargados. Aqui la escritura de la bitacora es un efecto
 * secundario de la busqueda real (TariffsService.buscar), no un endpoint aparte
 * que el front tiene que acordarse de llamar.
 */
@Injectable()
export class SearchesService {
  constructor(
    @InjectRepository(Search)
    private readonly searches: Repository<Search>,
  ) {}

  async registrar(registro: RegistroBusqueda): Promise<void> {
    await this.searches.save(
      this.searches.create({
        term: registro.term,
        scope: registro.scope,
        results: registro.results,
        userId: registro.userId,
      }),
    );
  }

  /**
   * Terminos mas buscados que NO encontraron nada.
   *
   * Es el dato de negocio que la bitacora existe para dar: cada termino de esta
   * lista es un sinonimo que hace falta capturar. Con el esquema del origen la
   * consulta era imposible — no se guardaba el numero de resultados.
   */
  async sinResultados(limite: number): Promise<TerminoFrecuente[]> {
    const filas = await this.searches
      .createQueryBuilder('s')
      .select('s.term', 'term')
      .addSelect('COUNT(*)', 'veces')
      .addSelect('MAX(s.results)', 'ultimos')
      .where('s.results = 0')
      .groupBy('s.term')
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy('s.term', 'ASC')
      .limit(limite)
      .getRawMany<{ term: string; veces: string; ultimos: string }>();

    return filas.map((f) => ({
      term: f.term,
      veces: Number(f.veces),
      ultimosResultados: Number(f.ultimos),
    }));
  }

  /** Terminos mas buscados, con o sin resultados. */
  async masBuscados(limite: number): Promise<TerminoFrecuente[]> {
    const filas = await this.searches
      .createQueryBuilder('s')
      .select('s.term', 'term')
      .addSelect('COUNT(*)', 'veces')
      .addSelect('MAX(s.results)', 'ultimos')
      .groupBy('s.term')
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy('s.term', 'ASC')
      .limit(limite)
      .getRawMany<{ term: string; veces: string; ultimos: string }>();

    return filas.map((f) => ({
      term: f.term,
      veces: Number(f.veces),
      ultimosResultados: Number(f.ultimos),
    }));
  }

  /**
   * Busquedas por dia de los ultimos N dias, para la grafica del tablero.
   *
   * `generate_series` rellena los dias SIN busquedas: sin eso, la grafica une
   * dos puntos separados por una semana como si fueran consecutivos y la linea
   * miente sobre la tendencia.
   */
  async porDia(dias: number): Promise<{ dia: string; total: number; sinResultados: number }[]> {
    const filas = await this.searches.query<
      { dia: string; total: number; sin_resultados: number }[]
    >(
      `SELECT to_char(d.dia, 'YYYY-MM-DD') AS dia,
              COUNT(s.id)::int            AS total,
              COUNT(s.id) FILTER (WHERE s.results = 0)::int AS sin_resultados
         FROM generate_series(
                (current_date - ($1::int - 1) * INTERVAL '1 day')::date,
                current_date,
                INTERVAL '1 day'
              ) AS d(dia)
         LEFT JOIN searches s ON s.created_at >= d.dia AND s.created_at < d.dia + INTERVAL '1 day'
        GROUP BY d.dia
        ORDER BY d.dia ASC`,
      [dias],
    );

    return filas.map((f) => ({
      dia: f.dia,
      total: f.total,
      sinResultados: f.sin_resultados,
    }));
  }
}
