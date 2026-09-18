import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';
import type { RespaldoCandidato } from '../dto/tariff-cleanup.dto';

/**
 * Renglon del respaldo: el estado ANTERIOR completo de un arancel movido a
 * sinonimos, con sus sinonimos y sus hijos.
 *
 * `tariffId` va deliberadamente **SIN llave foranea a `tariffs`**: la fila a la
 * que apunta ya no existe cuando el respaldo se lee — ese es justo el punto. Una
 * FK aqui haria el diseño imposible, y el motivo queda escrito para que nadie la
 * "arregle" despues.
 */
@Entity({ name: 'synonym_cleanup_items' })
@Unique('uq_cleanup_item', ['batchId', 'tariffId'])
export class SynonymCleanupItem {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: string;

  @Column({ name: 'batch_id', type: 'text' })
  batchId!: string;

  /** Id ORIGINAL del arancel borrado. Es la memoria de la operacion. */
  @Column({ name: 'tariff_id', type: 'bigint' })
  tariffId!: string;

  @Column({ name: 'target_tariff_id', type: 'bigint' })
  targetTariffId!: string;

  @Column({ type: 'jsonb' })
  snapshot!: RespaldoCandidato;

  /**
   * El sinonimo que la limpieza inserto en el arancel destino, o `null` si el
   * termino ya existia y se omitio por duplicado. La restauracion lo usa para
   * saber que borrar y que dejar en paz.
   */
  @Column({ name: 'created_synonym_id', type: 'bigint', nullable: true })
  createdSynonymId!: string | null;
}
