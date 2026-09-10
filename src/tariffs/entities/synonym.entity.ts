import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Tariff } from './tariff.entity';

/**
 * Sinonimo: termino comercial con el que la gente busca un arancel
 * ("Cafe molido sin descafeinar" -> 0901.21.00). Es el corazon de la busqueda.
 *
 * Dos restricciones deliberadas, las dos con consecuencia visible:
 *  - `tariff_id` pasa a NOT NULL. Un sinonimo sin arancel es una fila que la
 *    busqueda encuentra y no puede resolver.
 *  - UNIQUE (tariff_id, description). Sin esta restriccion el mismo termino se
 *    repite en el mismo arancel: en los datos reales habia 215 filas asi.
 */
@Entity({ name: 'synonyms' })
@Unique('uq_synonyms_tariff_desc', ['tariffId', 'description'])
export class Synonym {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: string;

  @Column({ name: 'tariff_id', type: 'bigint' })
  tariffId!: string;

  @ManyToOne(() => Tariff, (t) => t.synonyms, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tariff_id' })
  tariff!: Tariff;

  @Column({ type: 'text' })
  description!: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'created_by', type: 'text', nullable: true })
  createdBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
