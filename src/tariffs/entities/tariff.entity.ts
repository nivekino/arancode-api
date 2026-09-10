import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { TariffLevel } from '../enums/tariff-level.enum';
import { Synonym } from './synonym.entity';

/**
 * Arancel. Porta la tabla `tariffs` del origen con los nombres normalizados
 * (`id_tariff` -> `id`, `id_whodidit` -> `created_by`, `status_id` -> `is_active`).
 * El mapeo completo esta en docs/01-plan-migracion.md seccion 3.
 *
 * Arbol auto-referencial de 5 niveles. `parent` NO es necesariamente el nivel
 * inmediato anterior: el arbol tiene huecos y un nivel 5 puede colgar
 * directamente de un capitulo. Ver `codigosAncestros` en tariff-code.ts.
 */
@Entity({ name: 'tariffs' })
@Unique('uq_tariffs_code', ['code'])
export class Tariff {
  // `bigint` llega del driver `pg` como STRING (un bigint no cabe con seguridad
  // en un number de JS). Se declara `string` para que quien compare o sume tenga
  // que convertir a proposito, en vez de confiar en un number que en runtime no
  // lo es. Los 11,306 registros actuales cabrian en un number; el tipo describe
  // la columna, no el tamaño de hoy.
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: string;

  @Column({ name: 'parent_id', type: 'bigint', nullable: true })
  parentId!: string | null;

  @ManyToOne(() => Tariff, (t) => t.children, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'parent_id' })
  parent!: Tariff | null;

  @OneToMany(() => Tariff, (t) => t.parent)
  children!: Tariff[];

  @Column({ type: 'varchar', length: 20 })
  code!: string;

  @Column({ type: 'text' })
  description!: string;

  /**
   * Derecho Arancelario a la Importacion, en porcentaje.
   *
   * `numeric` en PostgreSQL y por tanto STRING desde el driver: `numeric` es
   * decimal exacto y convertirlo a `number` al leer perderia esa exactitud, que
   * es justo la razon de haberlo cambiado de `float(10,2)` a `numeric(6,2)`. El
   * DTO lo convierte una sola vez, al salir.
   */
  @Column({ type: 'numeric', precision: 6, scale: 2, nullable: true })
  dai!: string | null;

  @Column({ name: 'external_reference', type: 'varchar', length: 100, nullable: true })
  externalReference!: string | null;

  @Index('idx_tariffs_level')
  @Column({ type: 'smallint' })
  level!: TariffLevel;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'created_by', type: 'text', nullable: true })
  createdBy!: string | null;

  @OneToMany(() => Synonym, (s) => s.tariff)
  synonyms!: Synonym[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
