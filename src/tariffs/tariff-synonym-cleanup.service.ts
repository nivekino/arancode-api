import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { APP_LOGGER } from '../common/logger/logger.tokens';
import { Synonym } from './entities/synonym.entity';
import { SynonymCleanupBatch } from './entities/synonym-cleanup-batch.entity';
import { SynonymCleanupItem } from './entities/synonym-cleanup-item.entity';
import { Tariff } from './entities/tariff.entity';
import { TariffLevel } from './enums/tariff-level.enum';
import type {
  AplicarLimpiezaDto,
  CandidatoSinonimoDto,
  ConfirmacionLimpiezaDto,
  ConteosLimpiezaDto,
  CuboCandidato,
  InformeCandidatosDto,
  InformeCandidatosSalidaDto,
  RenglonLimpiezaDto,
  RespaldoCandidato,
  ResultadoLimpiezaDto,
  ResultadoRestauracionDto,
  ResumenCandidatosDto,
} from './dto/tariff-cleanup.dto';

/** Contexto de las lineas de bitacora de este servicio. */
const CONTEXTO = 'TariffSynonymCleanupService';

/**
 * El motivo por el que un candidato con DAI capturado no se puede aplicar.
 *
 * Decision del 2026-09-17 (P6 del §9 del diseño): **se excluyen del alcance**.
 * Con DAI capturado lo probable es que NO sea un texto de sinonimo sino un
 * arancel legitimo mal colgado, y el arreglo correcto es recolgarlo de un
 * ancestro real — otro problema, otra feature.
 */
const MOTIVO_FUERA_DE_ALCANCE =
  'Tiene DAI capturado: probablemente es un arancel legitimo mal colgado y queda fuera del ' +
  'alcance de esta limpieza. Se atiende como "recolgar aranceles mal ubicados".';

/** Fila cruda del informe, tal como la entrega el driver `pg`. */
interface FilaInforme {
  id: string;
  code: string;
  description: string;
  /** `numeric` llega como STRING. Se convierte una sola vez, al salir al DTO. */
  dai: string | null;
  external_reference: string | null;
  is_active: boolean;
  created_at: Date;
  parent_id: string;
  parent_code: string;
  parent_description: string;
  /** `count(*)` es `bigint`: tambien llega como cadena. */
  own_synonym_count: string;
  own_children_count: string;
  duplicate_on_parent: boolean;
  code_extends_parent: boolean;
}

/** Fila del candidato o de su destino, ya bloqueada, con el nivel de su padre. */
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

/**
 * Lo que la restauracion va contando renglon por renglon.
 *
 * Los sinonimos van separados en **recreados** y **reasignados** a proposito: un
 * solo numero no distingue la fila que se reinserto de la que solo cambio de
 * arancel, y esa diferencia es justo la que se perdia en silencio.
 */
interface ConteosRestauracion {
  restoredTariffs: number;
  recreatedSynonyms: number;
  reassignedSynonyms: number;
  restoredChildren: number;
  editedSynonyms: number;
  notRecreatedDuplicateTerms: number;
}

/**
 * Reversion deliberada del ensayo (`dryRun`).
 *
 * Es una excepcion **interna del modulo** y nunca sale por HTTP: se lanza al
 * final de la transaccion para que PostgreSQL haga `ROLLBACK`, y se atrapa justo
 * afuera para devolver los conteos que el lote *habria* dejado. Un `dryRun`
 * implementado sin excepcion —decidiendo paso a paso si escribir— seria un
 * camino de codigo distinto del real, y entonces el ensayo no ensayaria nada.
 */
class ReversionDeEnsayo extends Error {
  constructor(readonly resultado: ResultadoLimpiezaDto) {
    super('Reversion deliberada del ensayo (dryRun)');
    this.name = 'ReversionDeEnsayo';
  }
}

/**
 * Separa los aranceles que en realidad son textos de sinonimo: los informa, los
 * mueve a `synonyms` y deshace el lote desde su respaldo.
 *
 * Espeja a `TariffExportService`: servicio propio, con su archivo y sus pruebas,
 * y una fase de RESOLUCION (`informe`) antes de la fase que ACTUA (`aplicar`).
 */
@Injectable()
export class TariffSynonymCleanupService {
  constructor(
    @InjectRepository(Tariff)
    private readonly tariffs: Repository<Tariff>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(APP_LOGGER)
    private readonly logger: LoggerService,
  ) {}

  // =========================================================================
  // Criterio 1 - El informe. Lectura PURA.
  // =========================================================================

  /**
   * Lista los candidatos con su padre, su codigo y su descripcion, **sin
   * modificar nada**.
   *
   * No abre transaccion y no llama a `save`, `update` ni `delete`: esa promesa es
   * lo unico que permite ejecutarlo contra la base real sin respaldo previo, y
   * hay una prueba que la fija. Tampoco escribe en la bitacora de busquedas: no
   * es una busqueda de usuario y ensuciaria la consulta `sinResultados` de
   * `SearchesService`, que es la que dice que sinonimos faltan.
   */
  async informe(consulta: InformeCandidatosDto): Promise<InformeCandidatosSalidaDto> {
    const filas = await this.consultaCandidatos().getRawMany<FilaInforme>();
    const todos = filas.map((fila) => aCandidato(fila));

    // El resumen se mide SIEMPRE sobre el total, nunca sobre la pagina: es la
    // respuesta a "cuantos casos requieren decision humana".
    const summary = resumir(todos);

    // El cubo es un calculo de la aplicacion, no una columna: filtrar y paginar
    // en SQL dejaria el resumen y la pagina contando universos distintos. El
    // conjunto esta cerrado (la API no puede crear relaciones nivel 5 -> nivel 5),
    // asi que repartirlo en memoria es correcto y barato.
    const filtrados =
      consulta.bucket === undefined
        ? todos
        : todos.filter((candidato) => candidato.bucket === consulta.bucket);

    return {
      items: filtrados.slice(consulta.skip, consulta.skip + consulta.take),
      total: filtrados.length,
      take: consulta.take,
      skip: consulta.skip,
      summary,
    };
  }

  // =========================================================================
  // Criterios 2 y 3 - Aplicar el lote aprobado
  // =========================================================================

  /**
   * Aplica la lista APROBADA, entera o nada, dentro de una sola transaccion.
   *
   * No decide nada por su cuenta (D11): la persona dice cual es el arancel real y
   * este metodo verifica, con bloqueo y dentro de la transaccion, que siga siendo
   * verdad.
   *
   * Con `dryRun: false` **exige** ademas `dto.confirmed`: los conteos que el
   * ensayo devolvio sobre este mismo lote. Se comparan con los MEDIDOS dentro de
   * la transaccion (`afirmarConfirmacion`), y un descuadre la deja sin `COMMIT`.
   * El ensayo y la aplicacion real recorren **el mismo camino** —la unica
   * diferencia es la `ReversionDeEnsayo` del final—, que es lo que hace que el
   * numero confirmado signifique algo.
   */
  async aplicar(dto: AplicarLimpiezaDto, usuarioId: string | null): Promise<ResultadoLimpiezaDto> {
    // Paso 1: la guarda del acoplamiento 13 convertida en un 400 de negocio. En
    // TypeORM 1.x un `delete` con criterio vacio LANZA, y el criterio se arma en
    // runtime a partir de esta lista.
    if (dto.items.length === 0) {
      throw new BadRequestException('El lote no trae ningun renglon aprobado: no hay que aplicar.');
    }
    const ids = dto.items.map((item) => item.tariffId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('El lote repite un mismo arancel en mas de un renglon.');
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const resultado = await this.aplicarEnTransaccion(manager, dto, usuarioId);
        if (dto.dryRun) {
          throw new ReversionDeEnsayo(resultado);
        }
        // Acoplamiento 19: Winston escribe a archivo rotado. Se registran el id
        // del lote y los conteos; NUNCA las descripciones ni el respaldo.
        this.logger.log(
          `Limpieza aplicada. Lote ${resultado.batchId}: ${resultado.applied} renglon(es), ` +
            `aranceles ${resultado.counts.before.tariffs} -> ${resultado.counts.after.tariffs}, ` +
            `sinonimos ${resultado.counts.before.synonyms} -> ${resultado.counts.after.synonyms}.`,
          CONTEXTO,
        );
        return resultado;
      });
    } catch (error) {
      if (error instanceof ReversionDeEnsayo) {
        this.logger.log(
          `Ensayo (dryRun) del lote ${error.resultado.batchId}: la transaccion revirtio a ` +
            'proposito y la base quedo intacta.',
          CONTEXTO,
        );
        return error.resultado;
      }
      throw error;
    }
  }

  // =========================================================================
  // Criterio 2 - Deshacer un lote desde su respaldo
  // =========================================================================

  /** Deshace un lote completo, en orden inverso al de `aplicar()` y en una sola transaccion. */
  async restaurar(batchId: string): Promise<ResultadoRestauracionDto> {
    return this.dataSource.transaction(async (manager) => {
      const repoLote = manager.getRepository(SynonymCleanupBatch);
      const repoRenglon = manager.getRepository(SynonymCleanupItem);
      const repoTariff = manager.getRepository(Tariff);
      const repoSyn = manager.getRepository(Synonym);

      const lote = await repoLote.findOne({ where: { id: batchId } });
      if (!lote) {
        throw new NotFoundException('Lote de limpieza no encontrado');
      }
      if (lote.restoredAt !== null) {
        throw new ConflictException('El lote ya se restauro: no se puede deshacer dos veces.');
      }

      const renglones = await repoRenglon.find({ where: { batchId } });
      const cuenta: ConteosRestauracion = {
        restoredTariffs: 0,
        recreatedSynonyms: 0,
        reassignedSynonyms: 0,
        restoredChildren: 0,
        editedSynonyms: 0,
        notRecreatedDuplicateTerms: 0,
      };

      for (const renglon of renglones) {
        await this.restaurarRenglon(repoTariff, repoSyn, renglon, cuenta);
      }

      const counts = await this.contar(repoTariff, repoSyn);
      // La guarda que a la vuelta atras le faltaba, y el espejo de la del paso 9
      // de `aplicar()`: se afirma TODAVIA dentro de la transaccion, asi que un
      // descuadre deja el lote sin COMMIT en vez de dar por buena una
      // restauracion incompleta.
      afirmarInvariantesRestauracion(lote.counts.before, counts, cuenta.editedSynonyms);

      await repoLote.update({ id: batchId }, { restoredAt: new Date() });
      const restoredSynonyms = cuenta.recreatedSynonyms + cuenta.reassignedSynonyms;

      this.logger.log(
        `Lote ${batchId} restaurado: ${cuenta.restoredTariffs} arancel(es), ` +
          `${restoredSynonyms} sinonimo(s) (${cuenta.recreatedSynonyms} recreado(s), ` +
          `${cuenta.reassignedSynonyms} reasignado(s)) y ${cuenta.restoredChildren} hijo(s) ` +
          'devueltos a su estado anterior.',
        CONTEXTO,
      );

      return {
        batchId,
        restoredTariffs: cuenta.restoredTariffs,
        restoredSynonyms,
        recreatedSynonyms: cuenta.recreatedSynonyms,
        reassignedSynonyms: cuenta.reassignedSynonyms,
        restoredChildren: cuenta.restoredChildren,
        editedSynonyms: cuenta.editedSynonyms,
        notRecreatedDuplicateTerms: cuenta.notRecreatedDuplicateTerms,
        counts,
      };
    });
  }

  /**
   * Deshace UN renglon del respaldo: el sinonimo que la limpieza creo, la fila del
   * arancel, sus sinonimos propios y sus hijos.
   *
   * Vive aparte de `restaurar()` porque es la parte que decide caso por caso, y
   * mezclarla con el manejo del lote hacia ilegible justo el camino donde estaba
   * el defecto.
   */
  private async restaurarRenglon(
    repoTariff: Repository<Tariff>,
    repoSyn: Repository<Synonym>,
    renglon: SynonymCleanupItem,
    cuenta: ConteosRestauracion,
  ): Promise<void> {
    const respaldo = renglon.snapshot;

    if (renglon.createdSynonymId === null) {
      // El termino se habia omitido por duplicado: NO se recrea nada, porque
      // nunca dejo de existir en el destino.
      cuenta.notRecreatedDuplicateTerms++;
    } else {
      const creado = await repoSyn.findOne({ where: { id: renglon.createdSynonymId } });
      if (creado !== null && creado.description === respaldo.tariff.description) {
        await repoSyn.delete({ id: creado.id });
      } else if (creado !== null) {
        // Alguien lo edito despues: destruir esa edicion seria peor que dejar
        // el sinonimo. Se reporta y no se toca.
        cuenta.editedSynonyms++;
      }
    }

    // El id ORIGINAL, y con SQL explicito a proposito.
    //
    // `repoTariff.insert({ id, ... })` NO conserva el id: sobre una columna
    // `@PrimaryGeneratedColumn` TypeORM descarta el valor que se le pasa y deja
    // que la secuencia asigne otro. Medido contra PostgreSQL real: restaurando
    // el arancel 6 la fila quedaba con id 7. El sintoma era un 23503 en
    // `fk_synonyms_tariff` al devolver los sinonimos a un id que ya no existia,
    // pero el daño de fondo era peor: la vuelta atras dejaba una COPIA con otra
    // identidad, no la fila original.
    //
    // Ningun mock puede ver esto —es comportamiento del ORM contra el motor—,
    // asi que lo cubre el Nivel B (B-C3 y B-C5), no una prueba unitaria.
    //
    // El `bigserial` no necesita `setval`: estos ids ya estaban asignados antes,
    // asi que la secuencia va por delante y no hay colision.
    await repoTariff.query(
      `INSERT INTO tariffs
         (id, parent_id, code, description, dai, external_reference, level, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        respaldo.tariff.id,
        respaldo.tariff.parentId,
        respaldo.tariff.code,
        respaldo.tariff.description,
        respaldo.tariff.dai,
        respaldo.tariff.externalReference,
        respaldo.tariff.level,
        respaldo.tariff.isActive,
        respaldo.tariff.createdBy,
      ],
    );
    cuenta.restoredTariffs++;

    for (const sinonimo of respaldo.synonyms) {
      // El sinonimo propio que al aplicar choco con `uq_synonyms_tariff_desc` NO
      // se reasigno: se BORRO (§6.4 del diseño). Esa fila ya no existe, y un
      // `update` sobre ella afecta 0 filas — el termino se perderia en silencio y
      // los conteos no volverian a `counts.before`. Se RECREA desde el respaldo,
      // que guarda `{ id, description, isActive, createdBy }` para esto.
      const vive = await repoSyn.findOne({ where: { id: sinonimo.id } });
      if (vive === null) {
        // SQL explicito por el MISMO motivo que el arancel de arriba: `insert()`
        // descarta el id sobre una columna generada. Aqui el defecto era latente
        // —solo se recorre cuando hubo choque con `uq_synonyms_tariff_desc`— y
        // por eso B-C3 no lo destapaba: lo cubre B-C5.
        await repoSyn.query(
          `INSERT INTO synonyms (id, tariff_id, description, is_active, created_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            sinonimo.id,
            renglon.tariffId,
            sinonimo.description,
            sinonimo.isActive,
            sinonimo.createdBy,
          ],
        );
        cuenta.recreatedSynonyms++;
      } else {
        await repoSyn.update({ id: sinonimo.id }, { tariffId: renglon.tariffId });
        cuenta.reassignedSynonyms++;
      }
    }

    for (const hijo of respaldo.children) {
      await repoTariff.update({ id: hijo.id }, { parentId: hijo.parentId });
      cuenta.restoredChildren++;
    }
  }

  // =========================================================================
  // Interno
  // =========================================================================

  /**
   * Los nueve pasos del §4.3 del diseño, en el orden que SI importa.
   *
   * Reasignar hijos y sinonimos va ANTES del borrado, y no es preferencia:
   * `fk_synonyms_tariff` es `ON DELETE CASCADE` —el borrado se llevaria los
   * terminos en silencio— y `fk_tariffs_parent` es `ON DELETE SET NULL` —los
   * hijos quedarian desgajados del arbol—.
   */
  private async aplicarEnTransaccion(
    manager: EntityManager,
    dto: AplicarLimpiezaDto,
    usuarioId: string | null,
  ): Promise<ResultadoLimpiezaDto> {
    const repoTariff = manager.getRepository(Tariff);
    const repoSyn = manager.getRepository(Synonym);
    const repoLote = manager.getRepository(SynonymCleanupBatch);
    const repoRenglon = manager.getRepository(SynonymCleanupItem);

    // Paso 2: bloqueo y revalidacion.
    const filas = await this.bloquearYRevalidar(repoTariff, dto.items);

    // Paso 3: conteos ANTES.
    const before = await this.contar(repoTariff, repoSyn);

    // Paso 4: respaldo, ANTES de modificar nada.
    const batchId = randomUUID();
    const respaldados: { item: RenglonLimpiezaDto; respaldo: RespaldoCandidato }[] = [];
    for (const item of dto.items) {
      respaldados.push({ item, respaldo: await this.respaldar(repoTariff, repoSyn, filas, item) });
    }
    await repoLote.save(
      repoLote.create({
        id: batchId,
        appliedBy: usuarioId,
        restoredAt: null,
        items: dto.items.length,
        counts: { before, after: before },
      }),
    );
    await repoRenglon.save(
      respaldados.map(({ item, respaldo }) =>
        repoRenglon.create({
          batchId,
          tariffId: item.tariffId,
          targetTariffId: item.targetTariffId,
          snapshot: respaldo,
          createdSynonymId: null,
        }),
      ),
    );

    // Pasos 5, 6 y 7, renglon por renglon.
    let createdSynonyms = 0;
    let skippedDuplicateTerms = 0;
    let reassignedSynonyms = 0;
    let skippedDuplicateSynonyms = 0;
    let reassignedChildren = 0;

    for (const { item, respaldo } of respaldados) {
      if (respaldo.children.length > 0) {
        // Criterio explicito y no vacio (acoplamiento 13).
        await repoTariff.update({ parentId: item.tariffId }, { parentId: item.targetTariffId });
        reassignedChildren += respaldo.children.length;
      }

      for (const sinonimo of respaldo.synonyms) {
        // Se comprueba ANTES, espejando `TariffImportService.importarSinonimos`:
        // en PostgreSQL un 23505 aborta la transaccion ENTERA, asi que atrapar el
        // error no sirve. La comparacion es sobre la descripcion CRUDA, que es
        // sobre lo que esta declarada `uq_synonyms_tariff_desc`.
        const choca = await repoSyn.exists({
          where: { tariffId: item.targetTariffId, description: sinonimo.description },
        });
        if (choca) {
          await repoSyn.delete({ id: sinonimo.id });
          skippedDuplicateSynonyms++;
        } else {
          await repoSyn.update({ id: sinonimo.id }, { tariffId: item.targetTariffId });
          reassignedSynonyms++;
        }
      }

      const yaEsta = await repoSyn.exists({
        where: { tariffId: item.targetTariffId, description: respaldo.tariff.description },
      });
      if (yaEsta) {
        skippedDuplicateTerms++;
      } else {
        const creado = await repoSyn.save(
          repoSyn.create({
            tariffId: item.targetTariffId,
            description: respaldo.tariff.description,
            // P4: hereda `is_active` del candidato. Un arancel dado de baja no
            // debe reaparecer como termino activo en la busqueda.
            isActive: respaldo.tariff.isActive,
            // P5: el administrador que aplica. El autor original queda en el
            // `snapshot`.
            createdBy: usuarioId,
          }),
        );
        createdSynonyms++;
        await repoRenglon.update(
          { batchId, tariffId: item.tariffId },
          { createdSynonymId: creado.id },
        );
      }
    }

    // Paso 8: borrado, con criterio explicito y ya comprobado no vacio.
    const ids = dto.items.map((item) => item.tariffId);
    const borrado = await repoTariff.delete({ id: In(ids) });
    if ((borrado.affected ?? 0) !== dto.items.length) {
      throw new InternalServerErrorException(
        `El borrado afecto ${borrado.affected ?? 0} fila(s) y se aprobaron ${dto.items.length}: ` +
          'el conteo no cuadra y la transaccion no se confirma.',
      );
    }

    // Paso 8b: lo que se FIRMO contra lo que la operacion encontro.
    //
    // Va aqui, no antes: `skippedDuplicateSynonyms` solo es definitivo cuando el
    // lote entero recorrio sus renglones —las colisiones las crea el propio lote
    // al avanzar— y el borrado ya informo cuantas filas afecto de verdad. Y va
    // TODAVIA dentro de la transaccion: si no cuadra, se lanza y no hay COMMIT.
    afirmarConfirmacion(dto, {
      synonymRowsToDelete: skippedDuplicateSynonyms,
      tariffsToRemove: borrado.affected ?? 0,
    });

    // Paso 9: el respaldo tiene que existir, y los conteos tienen que cuadrar.
    // Todo esto TODAVIA dentro de la transaccion: si algo falla, no hay COMMIT.
    const respaldadas = await repoRenglon.count({ where: { batchId } });
    if (respaldadas !== dto.items.length) {
      throw new InternalServerErrorException(
        `El respaldo del lote ${batchId} tiene ${respaldadas} renglon(es) y se aplicaron ` +
          `${dto.items.length}: sin respaldo completo la operacion no es reversible.`,
      );
    }

    const after = await this.contar(repoTariff, repoSyn);
    afirmarInvariantes(before, after, {
      aplicados: dto.items.length,
      creados: createdSynonyms,
      borradosPorDuplicado: skippedDuplicateSynonyms,
    });

    await repoLote.update({ id: batchId }, { counts: { before, after } });

    return {
      batchId,
      dryRun: dto.dryRun,
      applied: dto.items.length,
      createdSynonyms,
      skippedDuplicateTerms,
      reassignedSynonyms,
      skippedDuplicateSynonyms,
      reassignedChildren,
      counts: { before, after },
    };
  }

  /**
   * Bloquea los candidatos y sus destinos y revalida cada renglon DENTRO de la
   * transaccion.
   *
   * El `FOR UPDATE` serializa contra una edicion simultanea: o la edicion espera,
   * o el lote revalida y rechaza. Un renglon invalido tira el lote **entero**:
   * aplicar "los buenos" y reportar "los malos" deja a quien firmo el informe sin
   * saber que quedo aplicado.
   */
  private async bloquearYRevalidar(
    repo: Repository<Tariff>,
    items: RenglonLimpiezaDto[],
  ): Promise<Map<string, FilaBloqueada>> {
    const ids = [
      ...new Set([...items.map((i) => i.tariffId), ...items.map((i) => i.targetTariffId)]),
    ];

    const filas = await repo
      .createQueryBuilder('h')
      .select([
        'h.id AS id',
        'h.parent_id AS parent_id',
        'h.code AS code',
        'h.description AS description',
        'h.dai AS dai',
        'h.external_reference AS external_reference',
        'h.is_active AS is_active',
        'h.level AS level',
        'h.created_by AS created_by',
      ])
      .addSelect('p.level', 'parent_level')
      .leftJoin(Tariff, 'p', 'p.id = h.parent_id')
      .where('h.id IN (:...ids)', { ids })
      .setLock('pessimistic_write', undefined, ['h'])
      .getRawMany<FilaBloqueada>();

    const porId = new Map(filas.map((fila) => [fila.id, fila]));
    const problemas: string[] = [];
    // Los candidatos del lote: todos se van a BORRAR, asi que ninguno puede ser a
    // la vez el arancel real de otro renglon.
    const candidatos = new Set(items.map((item) => item.tariffId));

    for (const item of items) {
      problemas.push(...problemasDelRenglon(item, porId, candidatos));
    }

    if (problemas.length > 0) {
      // Solo ids y motivos: ninguna descripcion del catalogo sale en el mensaje.
      throw new BadRequestException(
        `El lote no se aplico porque ${problemas.length} renglon(es) ya no son candidatos ` +
          `legitimos: ${problemas.join('; ')}.`,
      );
    }

    return porId;
  }

  /** Estado ANTERIOR completo de un candidato: su fila, sus sinonimos y sus hijos. */
  private async respaldar(
    repoTariff: Repository<Tariff>,
    repoSyn: Repository<Synonym>,
    filas: Map<string, FilaBloqueada>,
    item: RenglonLimpiezaDto,
  ): Promise<RespaldoCandidato> {
    const fila = filas.get(item.tariffId);
    if (fila === undefined) {
      throw new InternalServerErrorException(
        `El arancel ${item.tariffId} no quedo bloqueado: no se puede respaldar.`,
      );
    }

    // Se cuentan y se guardan ANTES de borrar: despues ya no hay a quien contar.
    const sinonimos = await repoSyn.find({ where: { tariffId: item.tariffId } });
    const hijos = await repoTariff.find({
      // `select` como objeto por columna: TypeORM 1.x ya no acepta `string[]`.
      where: { parentId: item.tariffId },
      select: { id: true, parentId: true },
    });

    return {
      tariff: {
        id: fila.id,
        parentId: fila.parent_id,
        code: fila.code,
        description: fila.description,
        dai: fila.dai,
        externalReference: fila.external_reference,
        level: fila.level,
        isActive: fila.is_active,
        createdBy: fila.created_by,
      },
      synonyms: sinonimos.map((s) => ({
        id: s.id,
        description: s.description,
        isActive: s.isActive,
        // Hace falta para RECREAR la fila tal cual si esta se borra por chocar
        // con `uq_synonyms_tariff_desc`: sin el autor, la vuelta atras dejaria
        // una fila parecida, no la misma.
        createdBy: s.createdBy,
      })),
      children: hijos.map((h) => ({ id: h.id, parentId: h.parentId })),
    };
  }

  /**
   * Las cuatro medidas del §4.7, en un orden fijo y en un solo lugar.
   *
   * Vive en un metodo unico a proposito: escritas dos veces (una para el ANTES y
   * otra para el DESPUES), el dia que alguien agregue una medida el invariante
   * compararia cosas distintas.
   */
  private async contar(
    repoTariff: Repository<Tariff>,
    repoSyn: Repository<Synonym>,
  ): Promise<ConteosLimpiezaDto> {
    const tariffs = await repoTariff.count();
    const orphanTariffs = await repoTariff.count({ where: { parentId: IsNull() } });
    const synonyms = await repoSyn.count();
    const levelFiveOnLevelFive = await repoTariff
      .createQueryBuilder('h')
      .innerJoin(Tariff, 'p', 'p.id = h.parent_id')
      .where('h.level = :nivel AND p.level = :nivel', { nivel: TariffLevel.ArancelNacional })
      .getCount();

    return { tariffs, synonyms, orphanTariffs, levelFiveOnLevelFive };
  }

  /**
   * Consulta del informe: los candidatos con su padre y la evidencia que una
   * persona necesita para decidir sin abrir `psql`.
   *
   * Un solo `SELECT` con `JOIN` sobre `idx_tariffs_parent`. `count(*)` y `EXISTS`
   * van como subconsultas por candidato porque el conjunto son 158 filas: un
   * `LEFT JOIN` con agregacion multiplicaria las filas y obligaria a reagrupar en
   * memoria.
   */
  private consultaCandidatos() {
    return (
      this.tariffs
        .createQueryBuilder('h')
        .select([
          'h.id AS id',
          'h.code AS code',
          'h.description AS description',
          'h.dai AS dai',
          'h.external_reference AS external_reference',
          'h.is_active AS is_active',
          'h.created_at AS created_at',
          'p.id AS parent_id',
          'p.code AS parent_code',
          'p.description AS parent_description',
        ])
        .addSelect(
          '(SELECT count(*) FROM synonyms s WHERE s.tariff_id = h.id)',
          'own_synonym_count',
        )
        .addSelect(
          '(SELECT count(*) FROM tariffs c WHERE c.parent_id = h.id)',
          'own_children_count',
        )
        // Igualdad EXACTA sobre la descripcion cruda: `uq_synonyms_tariff_desc`
        // esta declarada sobre `description`, no sobre `arancode_normalizar(...)`.
        .addSelect(
          'EXISTS (SELECT 1 FROM synonyms d WHERE d.tariff_id = p.id AND d.description = h.description)',
          'duplicate_on_parent',
        )
        // Sobre los DIGITOS del codigo: el prefijo con puntos casa con codigos de
        // otras ramas.
        .addSelect(
          "replace(h.code, '.', '') LIKE replace(p.code, '.', '') || '%'",
          'code_extends_parent',
        )
        .innerJoin(Tariff, 'p', 'p.id = h.parent_id')
        .where('h.level = :nivel AND p.level = :nivel', { nivel: TariffLevel.ArancelNacional })
        .orderBy('h.code', 'ASC')
    );
  }
}

/**
 * Los motivos por los que UN renglon ya no es un candidato legitimo, revalidados
 * dentro de la transaccion y con la fila ya bloqueada.
 *
 * Es una funcion pura y devuelve **todos** los motivos, no el primero: quien
 * firmo el informe necesita ver de una vez todo lo que hay que corregir.
 */
function problemasDelRenglon(
  item: RenglonLimpiezaDto,
  porId: Map<string, FilaBloqueada>,
  candidatos: Set<string>,
): string[] {
  const problemas: string[] = [];
  const candidato = porId.get(item.tariffId);
  const destino = porId.get(item.targetTariffId);

  if (candidato === undefined) {
    problemas.push(`${item.tariffId}: el arancel ya no existe`);
  } else {
    if (candidato.level !== TariffLevel.ArancelNacional) {
      problemas.push(`${item.tariffId}: ya no es un arancel de nivel 5`);
    }
    if (candidato.parent_level !== TariffLevel.ArancelNacional) {
      problemas.push(
        `${item.tariffId}: su padre ya no es de nivel 5, no es una relacion irregular`,
      );
    }
    if (candidato.dai !== null) {
      problemas.push(`${item.tariffId}: ${MOTIVO_FUERA_DE_ALCANCE}`);
    }
  }

  if (destino === undefined) {
    problemas.push(`${item.targetTariffId}: el arancel real indicado no existe`);
  } else if (destino.level !== TariffLevel.ArancelNacional) {
    problemas.push(`${item.targetTariffId}: el arancel real indicado no es de nivel 5`);
  }

  if (item.tariffId === item.targetTariffId) {
    problemas.push(`${item.tariffId}: no puede ser su propio arancel real`);
  } else if (candidatos.has(item.targetTariffId)) {
    // El destino tambien se borra en este lote: el `ON DELETE CASCADE` de
    // `fk_synonyms_tariff` se llevaria los sinonimos recien movidos y el paso 9
    // abortaria la transaccion con un 500. Es un 400 de negocio con su motivo,
    // no un descuadre de invariantes.
    problemas.push(
      `${item.tariffId}: su arancel real ${item.targetTariffId} es a su vez candidato de este ` +
        'mismo lote y tambien se borraria',
    );
  }

  return problemas;
}

/**
 * Clasifica un candidato en su cubo. Los cubos no son excluyentes: cae en el mas
 * restrictivo (C > D > B > A).
 */
function clasificar(fila: FilaInforme): CuboCandidato {
  const pareceArancelLegitimo =
    fila.dai !== null || fila.external_reference !== null || fila.code_extends_parent;
  if (pareceArancelLegitimo) return 'C';
  if (fila.duplicate_on_parent) return 'D';
  if (Number(fila.own_synonym_count) > 0 || Number(fila.own_children_count) > 0) return 'B';
  return 'A';
}

/** Mapeo al DTO **enumerando lo que sale**: `created_by` es el id de una persona y no sale. */
function aCandidato(fila: FilaInforme): CandidatoSinonimoDto {
  const fueraDeAlcance = fila.dai !== null;
  return {
    id: fila.id,
    code: fila.code,
    description: fila.description,
    dai: fila.dai === null ? null : Number(fila.dai),
    externalReference: fila.external_reference,
    isActive: fila.is_active,
    createdAt: fila.created_at,
    parentId: fila.parent_id,
    parentCode: fila.parent_code,
    parentDescription: fila.parent_description,
    ownSynonymCount: Number(fila.own_synonym_count),
    ownChildrenCount: Number(fila.own_children_count),
    duplicateOnParent: fila.duplicate_on_parent,
    codeExtendsParent: fila.code_extends_parent,
    // Sugerencia, no decision: es el padre actual (§3.1 del diseño).
    suggestedTargetId: fila.parent_id,
    bucket: clasificar(fila),
    outOfScope: fueraDeAlcance,
    outOfScopeReason: fueraDeAlcance ? MOTIVO_FUERA_DE_ALCANCE : null,
  };
}

function resumir(candidatos: CandidatoSinonimoDto[]): ResumenCandidatosDto {
  const byBucket = { A: 0, B: 0, C: 0, D: 0 };
  let withOwnSynonyms = 0;
  let withOwnChildren = 0;
  let withCapturedDai = 0;
  let withCollision = 0;
  let outOfScope = 0;

  for (const candidato of candidatos) {
    byBucket[candidato.bucket]++;
    if (candidato.ownSynonymCount > 0) withOwnSynonyms++;
    if (candidato.ownChildrenCount > 0) withOwnChildren++;
    if (candidato.dai !== null) withCapturedDai++;
    if (candidato.duplicateOnParent) withCollision++;
    if (candidato.outOfScope) outOfScope++;
  }

  return {
    total: candidatos.length,
    byBucket,
    withOwnSynonyms,
    withOwnChildren,
    withCapturedDai,
    withCollision,
    outOfScope,
  };
}

/**
 * El ensayo es lo que se firma: lo CONFIRMADO contra lo que la operacion ENCONTRO.
 *
 * Existe porque el informe **no puede** anticipar cuantas filas de `synonyms` se
 * borraran —las colisiones las crea el propio lote al avanzar, medido el
 * 2026-09-18: un candidato aislado produce 0 y los 158 juntos produjeron 106— y
 * el unico que conoce ese numero es `apply` con `dryRun: true`. Sin esta guarda,
 * "corre el ensayo antes de aplicar" es un procedimiento escrito que alguien se
 * salta; con ella, lo hace cumplir el servidor.
 *
 * Se llama TODAVIA dentro de la transaccion, asi que un descuadre la deja sin
 * `COMMIT` en vez de dar por buena una operacion que nadie firmo. Un
 * `ConflictException` (409) es lo coherente con el resto del servicio: el estado
 * del catalogo cambio respecto de lo que quien llama creia.
 *
 * El mensaje solo lleva **numeros**: ninguna descripcion del catalogo ni ningun
 * id sale en el, porque este texto viaja al cliente y a la bitacora.
 */
function afirmarConfirmacion(dto: AplicarLimpiezaDto, encontrado: ConfirmacionLimpiezaDto): void {
  // El ensayo PRODUCE el numero; no hay nada que confirmar al pedirlo.
  if (dto.dryRun) return;

  const confirmado = dto.confirmed;
  if (confirmado === undefined) {
    throw new ConflictException(
      'El lote no se aplico: para escribir de verdad hay que confirmar los conteos que ' +
        'devolvio el ensayo (dryRun). Corre el ensayo sobre este mismo lote y vuelve a ' +
        'intentarlo con su resultado.',
    );
  }

  const etiquetas: [keyof ConfirmacionLimpiezaDto, string][] = [
    ['synonymRowsToDelete', 'filas de sinonimo por borrar'],
    ['tariffsToRemove', 'aranceles por retirar'],
  ];
  const descuadres = etiquetas
    .filter(([campo]) => confirmado[campo] !== encontrado[campo])
    .map(
      ([campo, etiqueta]) =>
        `${etiqueta}: se confirmaron ${confirmado[campo]} y se encontraron ${encontrado[campo]}`,
    );

  if (descuadres.length > 0) {
    throw new ConflictException(
      `El lote no se aplico porque lo confirmado ya no coincide con lo que la operacion ` +
        `encontro (${descuadres.join('; ')}): la transaccion no se confirma. Vuelve a correr el ` +
        'ensayo (dryRun) y firma el resultado nuevo.',
    );
  }
}

/**
 * Los invariantes del §4.7, afirmados TODAVIA dentro de la transaccion: si uno no
 * se cumple se lanza, y el `COMMIT` no ocurre.
 *
 * La contabilidad de `synonyms` es `despues = antes + creados − borradosPorDuplicado`:
 * los sinonimos propios se REASIGNAN con un `UPDATE`, asi que esas filas no
 * cambian el conteo; las unicas que desaparecen son las que chocaban con un
 * termino que el destino ya tenia, y esas van contadas y reportadas.
 */
function afirmarInvariantes(
  before: ConteosLimpiezaDto,
  after: ConteosLimpiezaDto,
  lote: { aplicados: number; creados: number; borradosPorDuplicado: number },
): void {
  const esperados = {
    tariffs: before.tariffs - lote.aplicados,
    synonyms: before.synonyms + lote.creados - lote.borradosPorDuplicado,
    orphanTariffs: before.orphanTariffs,
    levelFiveOnLevelFive: before.levelFiveOnLevelFive - lote.aplicados,
  };

  const descuadres = descuadresDe(after, esperados);

  if (descuadres.length > 0) {
    throw new InternalServerErrorException(
      `El conteo posterior no cuadra (${descuadres.join('; ')}): la transaccion no se confirma.`,
    );
  }
}

/**
 * Los campos que no cuadran, con su etiqueta en español y en un orden fijo.
 *
 * Vive en un solo lugar porque lo usan los DOS invariantes —el de `aplicar()` y
 * el de `restaurar()`— y escribir la comparacion dos veces es como se cuelan los
 * descuadres que nadie reporta.
 */
function descuadresDe(after: ConteosLimpiezaDto, esperados: ConteosLimpiezaDto): string[] {
  const etiquetas: [keyof ConteosLimpiezaDto, string][] = [
    ['tariffs', 'aranceles'],
    ['synonyms', 'sinonimos'],
    ['orphanTariffs', 'aranceles sin padre'],
    ['levelFiveOnLevelFive', 'relaciones nivel 5 a nivel 5'],
  ];

  return etiquetas
    .filter(([campo]) => after[campo] !== esperados[campo])
    .map(([campo, etiqueta]) => `${etiqueta} ${after[campo]} en vez de ${esperados[campo]}`);
}

/**
 * El invariante de la VUELTA ATRAS, afirmado todavia dentro de la transaccion:
 * tras restaurar, los conteos tienen que volver a ser **exactamente** los de
 * `counts.before` del lote (paso 6 del apartado "Como se restaura" del diseño).
 *
 * Es el espejo de `afirmarInvariantes` y la guarda que le faltaba al criterio 2.
 * La unica diferencia admitida es el sinonimo que la limpieza creo y que alguien
 * EDITO despues: no se borra —destruir esa edicion seria peor que dejarlo— y por
 * eso suma, con su conteo propio en el resultado.
 */
function afirmarInvariantesRestauracion(
  before: ConteosLimpiezaDto,
  after: ConteosLimpiezaDto,
  editados: number,
): void {
  const esperados: ConteosLimpiezaDto = {
    tariffs: before.tariffs,
    synonyms: before.synonyms + editados,
    orphanTariffs: before.orphanTariffs,
    levelFiveOnLevelFive: before.levelFiveOnLevelFive,
  };

  const descuadres = descuadresDe(after, esperados);
  if (descuadres.length > 0) {
    throw new InternalServerErrorException(
      `La restauracion no devolvio al estado anterior (${descuadres.join('; ')}): la ` +
        'transaccion no se confirma.',
    );
  }
}
