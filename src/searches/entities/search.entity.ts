import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { SearchScope } from '../search-scope.enum';

/**
 * Bitacora de busquedas. Porta la tabla `searches` del origen.
 *
 * `results` no existia: es el dato que convierte la bitacora en informacion. Una
 * busqueda con 0 resultados es un sinonimo que hace falta capturar, y sin la
 * columna esa informacion no se puede recuperar despues.
 */
@Entity({ name: 'searches' })
export class Search {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: string;

  @Column({ type: 'text' })
  term!: string;

  // `enumName` obligatorio: sin el, TypeORM nombraria el tipo
  // `searches_scope_enum` y no encontraria el `search_scope` que ya creo
  // sql/001-esquema.sql — con `synchronize` activo intentaria crear un segundo
  // tipo con el mismo dominio.
  @Column({ type: 'enum', enum: SearchScope, enumName: 'search_scope' })
  scope!: SearchScope;

  @Column({ type: 'int', default: 0 })
  results!: number;

  @Column({ name: 'user_id', type: 'text', nullable: true })
  userId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
