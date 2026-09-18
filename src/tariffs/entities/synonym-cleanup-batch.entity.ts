import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import type { ConteosLimpiezaDto } from '../dto/tariff-cleanup.dto';

/**
 * Lote de la limpieza de aranceles que eran textos de sinonimo (feature #2).
 *
 * Vive en la MISMA base y se escribe DENTRO de la misma transaccion que el
 * cambio: esa es la propiedad que ningun archivo en disco puede dar — o existen
 * el respaldo y el cambio, o no existe ninguno de los dos.
 *
 * El esquema lo define `sql/001-esquema.sql`, no esta entidad (`synchronize`
 * esta apagado siempre). Se aplica con `pnpm run db:cargar -- --solo-esquema`.
 */
@Entity({ name: 'synonym_cleanup_batches' })
export class SynonymCleanupBatch {
  /** `text` y no `bigserial`: lo genera la aplicacion (`randomUUID`). */
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @CreateDateColumn({ name: 'applied_at', type: 'timestamptz' })
  appliedAt!: Date;

  /**
   * El administrador que aplico el lote. Referencia a `auth_user`, que es tabla
   * de better-auth y **no participa de las transacciones de TypeORM**
   * (acoplamiento 2): aqui solo se LEE el id que ya trae la sesion. El
   * `ON DELETE SET NULL` de la llave foranea es lo que mantiene vivo el respaldo
   * si esa persona se da de baja.
   */
  @Column({ name: 'applied_by', type: 'text', nullable: true })
  appliedBy!: string | null;

  /** No nulo = el lote ya se deshizo. Es lo que impide restaurarlo dos veces. */
  @Column({ name: 'restored_at', type: 'timestamptz', nullable: true })
  restoredAt!: Date | null;

  @Column({ type: 'integer', default: 0 })
  items!: number;

  /**
   * Conteos ANTES y DESPUES (§4.7 del diseño). Se guardan para que el informe de
   * lo que paso **sobreviva al proceso** y una persona pueda auditarlo dias
   * despues.
   */
  @Column({ type: 'jsonb' })
  counts!: { before: ConteosLimpiezaDto; after: ConteosLimpiezaDto };
}
