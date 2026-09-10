import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SearchScope } from '../searches/search-scope.enum';
import { SearchesService } from '../searches/searches.service';
import { Synonym } from './entities/synonym.entity';
import { Tariff } from './entities/tariff.entity';
import { ETIQUETAS_NIVEL, TariffLevel } from './enums/tariff-level.enum';
import {
  codigosAncestros,
  normalizarCodigo,
  prefijoDescendientes,
  soloDigitos,
} from './tariff-code';
import type {
  ActualizarArancelDto,
  ArancelDto,
  BuscarArancelesDto,
  CrearArancelDto,
  CrearSinonimoDto,
  ListaArancelesDto,
  ListarArancelesDto,
  RespuestaBusquedaDto,
  ResultadoBusquedaDto,
  SinonimoDto,
} from './dto/tariff.dto';

/**
 * Fila cruda que devuelven las consultas del arbol. `getRawMany` no hidrata
 * entidades, y aqui hace falta: `has_children` y los sinonimos agregados no son
 * columnas de la entidad.
 */
interface FilaArancel {
  id: string;
  parent_id: string | null;
  code: string;
  description: string;
  dai: string | null;
  external_reference: string | null;
  // `TariffLevel` y no `number`: la columna es smallint con CHECK 1..5, asi que
  // el dominio esta garantizado por la base. Declararlo `number` obligaba a un
  // `as TariffLevel` al indexar ETIQUETAS_NIVEL, y `eslint --fix` borra esa
  // asercion dejando el codigo sin compilar.
  level: TariffLevel;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  has_children: boolean;
}

@Injectable()
export class TariffsService {
  constructor(
    @InjectRepository(Tariff)
    private readonly tariffs: Repository<Tariff>,
    @InjectRepository(Synonym)
    private readonly synonyms: Repository<Synonym>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly searches: SearchesService,
  ) {}

  // =========================================================================
  // Lectura del arbol
  // =========================================================================

  /**
   * Lista aranceles por rama, nivel o raiz, **paginado**.
   *
   * El origen no paginaba: `TariffsController::list` leia `take` y `skip` de la
   * peticion y no los usaba — llamaba a `getTariffsWithSynonyms()`, que trae los
   * 11,306 aranceles con un LEFT JOIN a sinonimos y los agrupa en PHP. Son unos
   * 3 MB de JSON en cada carga de la pantalla, y el arbol del front los recibia
   * todos para mostrar 99 capitulos.
   */
  async listar(consulta: ListarArancelesDto): Promise<ListaArancelesDto> {
    const qb = this.consultaBase();

    if (consulta.roots) {
      qb.andWhere('t.parent_id IS NULL');
    } else if (consulta.parentId !== undefined) {
      qb.andWhere('t.parent_id = :parentId', { parentId: consulta.parentId });
    }
    if (consulta.level !== undefined) {
      qb.andWhere('t.level = :level', { level: consulta.level });
    }

    // El conteo se pide con su propia consulta y sobre la MISMA condicion.
    // `getManyAndCount` no sirve aqui: la consulta usa getRawMany por las
    // columnas calculadas, y ese metodo cuenta entidades hidratadas.
    const total = await qb.clone().select('COUNT(DISTINCT t.id)', 'n').getRawOne<{ n: string }>();

    const filas = await qb
      .orderBy('t.code', 'ASC')
      .limit(consulta.take)
      .offset(consulta.skip)
      .getRawMany<FilaArancel>();

    const items = await this.conSinonimos(filas);

    return {
      items,
      total: Number(total?.n ?? 0),
      take: consulta.take,
      skip: consulta.skip,
    };
  }

  /** Un arancel con sus sinonimos, o 404. */
  async obtener(id: string): Promise<ArancelDto> {
    const fila = await this.consultaBase().andWhere('t.id = :id', { id }).getRawOne<FilaArancel>();

    if (!fila) {
      throw new NotFoundException('Arancel no encontrado');
    }

    const [dto] = await this.conSinonimos([fila]);
    // `conSinonimos` devuelve un elemento por fila recibida: con una fila, el
    // primero existe. El `??` esta por `noUncheckedIndexedAccess`, no porque
    // pueda faltar.
    return dto ?? this.aDto(fila, []);
  }

  /**
   * Cadena de ancestros de un arancel, de la raiz hacia el propio arancel.
   *
   * Lo necesita el front para poder abrir el arbol directo en un resultado de
   * busqueda: sin la ruta, un arancel de nivel 5 encontrado por su sinonimo no
   * se puede mostrar en su lugar del arbol sin cargar todo.
   *
   * Se resuelve con un CTE recursivo — una sola ida a la base. El origen no
   * tenia este endpoint: el front cargaba el arbol completo y por eso no le
   * hacia falta.
   */
  async ruta(id: string): Promise<ArancelDto[]> {
    const filas = await this.dataSource.query<FilaArancel[]>(
      `WITH RECURSIVE ruta AS (
         SELECT t.* FROM tariffs t WHERE t.id = $1
         UNION ALL
         SELECT p.* FROM tariffs p JOIN ruta r ON p.id = r.parent_id
       )
       SELECT ruta.*, EXISTS (SELECT 1 FROM tariffs h WHERE h.parent_id = ruta.id) AS has_children
       FROM ruta ORDER BY ruta.level ASC`,
      [id],
    );

    if (filas.length === 0) {
      throw new NotFoundException('Arancel no encontrado');
    }

    return this.conSinonimos(filas);
  }

  // =========================================================================
  // Busqueda
  // =========================================================================

  /**
   * Busca aranceles por codigo, descripcion o sinonimo, y registra la busqueda.
   *
   * La comparacion pasa por `arancode_normalizar()` en los DOS lados — la columna
   * y el termino — porque es la unica forma de usar los indices GIN de trigramas
   * de sql/002-indices-busqueda.sql. Comparar contra la columna cruda tambien
   * devuelve resultados correctos, pero con un recorrido completo de la tabla en
   * cada tecleo.
   *
   * En el origen esta busqueda ocurria **en el navegador**: el front cargaba los
   * 11,306 aranceles y filtraba con `Array.filter` sobre cadenas normalizadas en
   * JavaScript. `SearchesController::search` solo guardaba el termino en la
   * bitacora; no buscaba nada.
   */
  async buscar(
    consulta: BuscarArancelesDto,
    usuarioId: string | null,
  ): Promise<RespuestaBusquedaDto> {
    const items = await this.ejecutarBusqueda(consulta);

    // La bitacora se escribe con el conteo real de resultados. El origen guardaba
    // el termino sin resultados, asi que no habia forma de saber cuales busquedas
    // no encontraron nada — que es justo el dato que dice que sinonimo falta.
    await this.searches.registrar({
      term: consulta.q,
      scope: consulta.scope,
      results: items.length,
      userId: usuarioId,
    });

    return { items, total: items.length, term: consulta.q, scope: consulta.scope };
  }

  private async ejecutarBusqueda(consulta: BuscarArancelesDto): Promise<ResultadoBusquedaDto[]> {
    const qb = this.consultaBase();

    if (consulta.scope === SearchScope.Synonyms) {
      // DISTINCT sobre t.id: un arancel con tres sinonimos que casan aparecia
      // tres veces. `matched_text` toma el primero por orden alfabetico para que
      // el resultado sea estable entre peticiones identicas.
      qb.innerJoin(Synonym, 's', 's.tariff_id = t.id')
        .andWhere('arancode_normalizar(s.description) LIKE :patron')
        .addSelect('MIN(s.description)', 'matched_text')
        .groupBy(
          't.id, t.parent_id, t.code, t.description, t.dai, t.external_reference, t.level, ' +
            't.is_active, t.created_at, t.updated_at',
        );
    } else if (consulta.scope === SearchScope.Code) {
      qb.andWhere('arancode_normalizar(t.code) LIKE :patron').addSelect('t.code', 'matched_text');
    } else {
      qb.andWhere('arancode_normalizar(t.description) LIKE :patron').addSelect(
        't.description',
        'matched_text',
      );
    }

    const filas = await qb
      .setParameter('patron', `%${normalizarTermino(consulta.q)}%`)
      .orderBy('t.code', 'ASC')
      .limit(consulta.take)
      .getRawMany<FilaArancel & { matched_text: string }>();

    const conSinonimos = await this.conSinonimos(filas);

    return conSinonimos.map((tariff, i) => ({
      tariff,
      matchedOn: consulta.scope,
      matchedText: filas[i]?.matched_text ?? tariff.description,
    }));
  }

  // =========================================================================
  // Escritura
  // =========================================================================

  /**
   * Da de alta un arancel: deduce su nivel y su codigo formateado, le busca padre
   * y **adopta** a los descendientes que estaban sin padre.
   *
   * La adopcion viene del origen (`TariffsController::add`), donde estaba escrita
   * cuatro veces —una rama `if` por nivel— y buscaba con
   * `where('code LIKE', $prefijo . '%')` sobre el codigo CON puntos. En el nivel 1
   * el prefijo era `'34'` sin punto, asi que tambien casaba con `'34.01'`,
   * `'3401'` y cualquier otro codigo que empezara con esos digitos: un capitulo
   * nuevo podia adoptar aranceles de otro capitulo. Aqui la comparacion es sobre
   * los DIGITOS, que no tienen ese problema.
   */
  async crear(dto: CrearArancelDto, usuarioId: string | null): Promise<ArancelDto> {
    const normalizado = normalizarCodigo(dto.code);
    if (normalizado === null) {
      throw new NotFoundException(
        `El codigo "${dto.code}" no corresponde a ningun nivel del arancel (1 a 11 digitos)`,
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const repoTariff = manager.getRepository(Tariff);

      const parentId = await this.buscarPadre(repoTariff, normalizado.code, normalizado.level);

      const creado = await repoTariff.save(
        repoTariff.create({
          code: normalizado.code,
          description: dto.description,
          dai: dto.dai === null ? null : dto.dai.toFixed(2),
          externalReference: dto.externalReference ?? null,
          level: normalizado.level,
          parentId,
          isActive: true,
          createdBy: usuarioId,
        }),
      );

      await this.adoptarHuerfanos(repoTariff, creado);

      return this.obtenerConManager(manager, creado.id);
    });
  }

  /**
   * Actualiza un arancel y **sincroniza** su lista de sinonimos, todo en una
   * transaccion.
   *
   * En el origen esto eran cuatro operaciones sueltas sin transaccion: el UPDATE
   * del arancel, un DELETE de los sinonimos ausentes, y un UPDATE o INSERT por
   * cada sinonimo. Si fallaba a la mitad, el arancel quedaba actualizado y sus
   * sinonimos a medias, sin forma de saber donde se corto.
   */
  async actualizar(id: string, dto: ActualizarArancelDto): Promise<ArancelDto> {
    return this.dataSource.transaction(async (manager) => {
      const repoTariff = manager.getRepository(Tariff);
      const arancel = await repoTariff.findOne({ where: { id } });
      if (!arancel) {
        throw new NotFoundException('Arancel no encontrado');
      }

      if (dto.code !== undefined) {
        const normalizado = normalizarCodigo(dto.code);
        if (normalizado === null) {
          throw new NotFoundException(
            `El codigo "${dto.code}" no corresponde a ningun nivel del arancel`,
          );
        }
        arancel.code = normalizado.code;
        // El nivel se RECALCULA del codigo, no se acepta del cliente. El origen
        // lo tomaba del cuerpo de la peticion
        // (`$this->request->getRawInputVar('level') ?: ...`), asi que se podia
        // guardar un codigo de 11 digitos con nivel 1 y el arbol quedaba
        // inconsistente sin que nada fallara.
        arancel.level = normalizado.level;
        arancel.parentId = await this.buscarPadre(
          repoTariff,
          normalizado.code,
          normalizado.level,
          id,
        );
      }
      if (dto.description !== undefined) arancel.description = dto.description;
      if (dto.dai !== undefined) arancel.dai = dto.dai === null ? null : dto.dai.toFixed(2);
      if (dto.externalReference !== undefined) {
        arancel.externalReference = dto.externalReference ?? null;
      }
      if (dto.isActive !== undefined) arancel.isActive = dto.isActive;

      await repoTariff.save(arancel);

      if (dto.synonyms !== undefined) {
        await this.sincronizarSinonimos(manager, id, dto.synonyms);
      }

      return this.obtenerConManager(manager, id);
    });
  }

  /**
   * Borra un arancel.
   *
   * Este endpoint **no existia** en el origen: el front lo llamaba
   * (`store.remove` hacia `DELETE tariffs/{id}` desde `app/Views/tariffs/index.js`)
   * pero `app/Config/Routes.php` no declaraba la ruta, asi que el boton de
   * eliminar respondia 404 con un mensaje de CodeIgniter.
   *
   * Los sinonimos caen con el arancel (CASCADE) y los aranceles hijos quedan sin
   * padre (SET NULL), no borrados: ver la justificacion en sql/001-esquema.sql.
   */
  async eliminar(
    id: string,
  ): Promise<{ id: string; deletedSynonyms: number; orphanedChildren: number }> {
    return this.dataSource.transaction(async (manager) => {
      const repoTariff = manager.getRepository(Tariff);
      const arancel = await repoTariff.findOne({ where: { id } });
      if (!arancel) {
        throw new NotFoundException('Arancel no encontrado');
      }

      // Se cuentan ANTES de borrar: despues del DELETE ya no hay a quien contar,
      // y quien borra un capitulo necesita saber cuantos aranceles quedaron
      // sueltos.
      const deletedSynonyms = await manager
        .getRepository(Synonym)
        .count({ where: { tariffId: id } });
      const orphanedChildren = await repoTariff.count({ where: { parentId: id } });

      // Criterio explicito y no vacio: en TypeORM 1.x un `delete({})` LANZA en
      // vez de borrar la tabla completa, y un criterio construido en runtime que
      // pueda quedar vacio es un 500 en produccion.
      await repoTariff.delete({ id });

      return { id, deletedSynonyms, orphanedChildren };
    });
  }

  /** Agrega un sinonimo a un arancel existente. */
  async agregarSinonimo(
    tariffId: string,
    dto: CrearSinonimoDto,
    usuarioId: string | null,
  ): Promise<SinonimoDto> {
    // Se comprueba que el arancel exista para responder 404 y no un 409 de llave
    // foranea: el origen lo validaba con `is_not_unique[tariffs.id_tariff]`, que
    // devolvia un 400 de validacion para un arancel inexistente.
    const existe = await this.tariffs.exists({ where: { id: tariffId } });
    if (!existe) {
      throw new NotFoundException('Arancel no encontrado');
    }

    const creado = await this.synonyms.save(
      this.synonyms.create({
        tariffId,
        description: dto.description,
        isActive: true,
        createdBy: usuarioId,
      }),
    );

    return { id: creado.id, description: creado.description, isActive: creado.isActive };
  }

  async eliminarSinonimo(tariffId: string, synonymId: string): Promise<{ id: string }> {
    const sinonimo = await this.synonyms.findOne({ where: { id: synonymId, tariffId } });
    if (!sinonimo) {
      throw new NotFoundException('Sinonimo no encontrado en ese arancel');
    }
    await this.synonyms.delete({ id: synonymId });
    return { id: synonymId };
  }

  // =========================================================================
  // Interno
  // =========================================================================

  /**
   * Consulta base del arbol: las columnas de la entidad mas `has_children`.
   *
   * `EXISTS` y no un `LEFT JOIN ... COUNT`: la pregunta es "tiene al menos uno",
   * y `EXISTS` se detiene en el primero. Con un conteo, cada fila del listado
   * recorreria todos sus descendientes para devolver un booleano.
   */
  private consultaBase() {
    return this.tariffs
      .createQueryBuilder('t')
      .select([
        't.id AS id',
        't.parent_id AS parent_id',
        't.code AS code',
        't.description AS description',
        't.dai AS dai',
        't.external_reference AS external_reference',
        't.level AS level',
        't.is_active AS is_active',
        't.created_at AS created_at',
        't.updated_at AS updated_at',
      ])
      .addSelect('EXISTS (SELECT 1 FROM tariffs h WHERE h.parent_id = t.id)', 'has_children');
  }

  /**
   * Adjunta los sinonimos a un conjunto de filas con UNA consulta.
   *
   * El origen tenia las dos variantes del problema N+1 en el mismo archivo:
   * `getAllTariffs` hacia una consulta de sinonimos POR arancel (11,306
   * consultas), y `getTariffsWithSynonyms` hacia un LEFT JOIN que multiplicaba
   * cada arancel por su numero de sinonimos y despues los reagrupaba en PHP.
   */
  private async conSinonimos(filas: FilaArancel[]): Promise<ArancelDto[]> {
    if (filas.length === 0) return [];

    const ids = filas.map((f) => f.id);
    const sinonimos = await this.synonyms
      .createQueryBuilder('s')
      .select([
        's.id AS id',
        's.tariff_id AS tariff_id',
        's.description AS description',
        's.is_active AS is_active',
      ])
      .where('s.tariff_id IN (:...ids)', { ids })
      .orderBy('s.description', 'ASC')
      .getRawMany<{ id: string; tariff_id: string; description: string; is_active: boolean }>();

    const porArancel = new Map<string, SinonimoDto[]>();
    for (const s of sinonimos) {
      const lista = porArancel.get(s.tariff_id) ?? [];
      lista.push({ id: s.id, description: s.description, isActive: s.is_active });
      porArancel.set(s.tariff_id, lista);
    }

    return filas.map((f) => this.aDto(f, porArancel.get(f.id) ?? []));
  }

  private aDto(fila: FilaArancel, synonyms: SinonimoDto[]): ArancelDto {
    const level = fila.level;
    return {
      id: fila.id,
      parentId: fila.parent_id,
      code: fila.code,
      description: fila.description,
      // `numeric` llega como cadena del driver: se convierte aqui, en el borde
      // de salida, y no antes. Ver el comentario de `dai` en tariff.entity.ts.
      dai: fila.dai === null ? null : Number(fila.dai),
      externalReference: fila.external_reference,
      level,
      levelLabel: ETIQUETAS_NIVEL[level],
      isActive: fila.is_active,
      hasChildren: fila.has_children,
      synonyms,
      createdAt: fila.created_at,
      updatedAt: fila.updated_at,
    };
  }

  private async obtenerConManager(
    manager: { getRepository: DataSource['getRepository'] },
    id: string,
  ): Promise<ArancelDto> {
    const filas = await manager
      .getRepository(Tariff)
      .createQueryBuilder('t')
      .select([
        't.id AS id',
        't.parent_id AS parent_id',
        't.code AS code',
        't.description AS description',
        't.dai AS dai',
        't.external_reference AS external_reference',
        't.level AS level',
        't.is_active AS is_active',
        't.created_at AS created_at',
        't.updated_at AS updated_at',
      ])
      .addSelect('EXISTS (SELECT 1 FROM tariffs h WHERE h.parent_id = t.id)', 'has_children')
      .where('t.id = :id', { id })
      .getRawOne<FilaArancel>();

    if (!filas) {
      throw new NotFoundException('Arancel no encontrado');
    }

    const sinonimos = await manager
      .getRepository(Synonym)
      .find({ where: { tariffId: id }, order: { description: 'ASC' } });

    return this.aDto(
      filas,
      sinonimos.map((s) => ({ id: s.id, description: s.description, isActive: s.isActive })),
    );
  }

  /**
   * Busca el padre de un codigo probando sus ancestros del mas cercano al mas
   * lejano, y se queda con el primero que exista.
   *
   * El orden es lo que hace correcta la funcion: el arbol del arancel tiene
   * huecos (hay aranceles de nivel 5 cuyo nivel 4 no esta capturado), asi que un
   * arancel puede colgar legitimamente de un capitulo. Devolver el ancestro mas
   * lejano seria igual de "valido" y pondria el arancel en la rama equivocada.
   */
  private async buscarPadre(
    repo: Repository<Tariff>,
    code: string,
    level: TariffLevel,
    excluirId?: string,
  ): Promise<string | null> {
    const candidatos = codigosAncestros(code, level);
    if (candidatos.length === 0) return null;

    const encontrados = await repo
      .createQueryBuilder('t')
      .select(['t.id AS id', 't.code AS code'])
      .where('t.code IN (:...candidatos)', { candidatos })
      .getRawMany<{ id: string; code: string }>();

    const porCodigo = new Map(encontrados.map((e) => [e.code, e.id]));

    for (const candidato of candidatos) {
      const id = porCodigo.get(candidato);
      // `excluirId` evita que un arancel se vuelva su propio padre al editarle el
      // codigo. El CHECK ck_tariffs_no_autopadre lo impediria de todos modos,
      // pero como un 500, no como un resultado correcto.
      if (id !== undefined && id !== excluirId) return id;
    }
    return null;
  }

  /**
   * Reasigna al arancel recien creado los descendientes que estaban sin padre.
   *
   * Solo toca los que tienen `parent_id IS NULL`: reasignar uno que ya tiene
   * padre moveria una rama entera del arbol como efecto secundario de un alta.
   */
  private async adoptarHuerfanos(repo: Repository<Tariff>, nuevo: Tariff): Promise<void> {
    if (nuevo.level === TariffLevel.ArancelNacional) return; // el nivel mas profundo no adopta

    const digitos = prefijoDescendientes(nuevo.code);

    await repo
      .createQueryBuilder()
      .update(Tariff)
      .set({ parentId: nuevo.id })
      .where('parent_id IS NULL')
      .andWhere('id <> :id', { id: nuevo.id })
      .andWhere('level > :level', { level: nuevo.level })
      // La comparacion es sobre los DIGITOS del codigo, con `replace`, no sobre
      // el texto con puntos: `'34'` como prefijo textual casa con `'34.01'` pero
      // tambien con `'3401.10.00'` de otro capitulo. Sobre digitos, `'34'` casa
      // exactamente con los descendientes de 34.
      .andWhere("replace(code, '.', '') LIKE :prefijo", { prefijo: `${digitos}%` })
      .execute();
  }

  /**
   * Deja la lista de sinonimos del arancel EXACTAMENTE como la manda el cliente:
   * borra los ausentes, actualiza los que traen id y da de alta los que no.
   *
   * El origen decidia entre actualizar y dar de alta por la presencia de
   * `created_at` en el objeto recibido — un campo de auditoria usado como bandera
   * de control. Aqui la señal es el `id`, que es lo que de verdad distingue un
   * registro existente de uno nuevo.
   */
  private async sincronizarSinonimos(
    manager: { getRepository: DataSource['getRepository'] },
    tariffId: string,
    deseados: { id?: string; description: string; isActive: boolean }[],
  ): Promise<void> {
    const repo = manager.getRepository(Synonym);
    const actuales = await repo.find({ where: { tariffId } });

    const idsDeseados = new Set(
      deseados.map((s) => s.id).filter((id): id is string => id !== undefined),
    );
    const aBorrar = actuales.filter((s) => !idsDeseados.has(s.id)).map((s) => s.id);

    if (aBorrar.length > 0) {
      // `In` explicito y la lista comprobada no vacia: con un arreglo vacio,
      // TypeORM 1.x lanza por criterio vacio (y en versiones viejas borraba la
      // tabla).
      await repo.createQueryBuilder().delete().from(Synonym).whereInIds(aBorrar).execute();
    }

    for (const deseado of deseados) {
      if (deseado.id !== undefined && idsDeseados.has(deseado.id)) {
        await repo.update(
          { id: deseado.id, tariffId },
          {
            description: deseado.description,
            isActive: deseado.isActive,
          },
        );
      } else {
        await repo.save(
          repo.create({
            tariffId,
            description: deseado.description,
            isActive: deseado.isActive,
          }),
        );
      }
    }
  }
}

/**
 * Normaliza un termino de busqueda igual que `arancode_normalizar()` de
 * PostgreSQL: sin acentos y en minusculas.
 *
 * Se aplica del lado de la aplicacion **ademas** de en la consulta porque el
 * patron `LIKE` se arma aqui: si el termino llega con acentos, el patron los
 * lleva y no casa con el valor normalizado del indice. Los dos lados tienen que
 * normalizar con la misma regla, y si esta cambia hay que cambiar tambien la
 * funcion SQL (y reconstruir los indices).
 *
 * `NFD` descompone "á" en "a" + acento combinante, y el rango U+0300 a U+036F
 * (Combining Diacritical Marks) borra el acento: es la version JavaScript de
 * `unaccent`. El rango se escribe con escapes y no con los caracteres literales
 * porque un diacritico combinante suelto en el codigo fuente es invisible en
 * cualquier editor.
 */
export function normalizarTermino(termino: string): string {
  return termino
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Reexportado para los specs y para el importador. */
export { soloDigitos };
