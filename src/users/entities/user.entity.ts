import { Column, CreateDateColumn, Entity, PrimaryColumn, Unique, UpdateDateColumn } from 'typeorm';
import { UserRole } from '../enums/user-role.enum';

/**
 * Usuario. Mapea la tabla `auth_user`, que es de **better-auth**.
 *
 * Dos cosas que no se pueden cambiar sin romper el login, y no las rompe ningun
 * test porque better-auth arma su propio SQL sin pasar por TypeORM:
 *
 *  1. Los nombres de columna en camelCase entre comillas (`"emailVerified"`,
 *     `"banReason"`, `"createdAt"`). better-auth consulta por esos nombres
 *     exactos. Renombrarlos a snake_case deja a TypeORM contento y a la libreria
 *     buscando una columna que no existe.
 *  2. `username` es un `additionalField` declarado en `auth.config.ts`, y
 *     `role`, `banned`, `banReason` y `banExpires` los declara el plugin
 *     `admin`. Si se agrega una columna aqui y no alla, better-auth no la
 *     escribe; si se declara alla y no aqui, TypeORM no la lee.
 *
 * Esta entidad existe para LEER (perfil, listado, autor de un arancel). Las
 * ALTAS y los cambios de contraseña los hace better-auth por su handler: crear
 * un usuario con `repository.save()` deja la tabla `auth_account` sin su
 * credencial y el usuario no puede iniciar sesion.
 */
@Entity({ name: 'auth_user' })
@Unique('uq_auth_user_email', ['email'])
@Unique('uq_auth_user_username', ['username'])
export class User {
  // TEXT y no uuid generado: los ids los genera better-auth, y los usuarios
  // migrados del volcado traen `usr_<id_user original>`.
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text' })
  email!: string;

  @Column({ name: 'emailVerified', type: 'boolean', default: false })
  emailVerified!: boolean;

  @Column({ type: 'text', nullable: true })
  image!: string | null;

  @Column({ type: 'text', nullable: true })
  username!: string | null;

  @Column({ type: 'text', default: UserRole.Client })
  role!: UserRole;

  /**
   * Del plugin `admin`. Sustituye al `status_id` del origen.
   *
   * Se llama `banned` y no `isActive` porque es la bandera que **better-auth
   * hace cumplir** al iniciar sesion. Una columna propia solo funcionaria
   * mientras alguien recordara consultarla en cada punto de entrada; el origen la
   * consultaba en un solo `if` de `AuthController::login`, y cualquier via de
   * acceso nueva la habria omitido sin que nada fallara.
   */
  @Column({ type: 'boolean', default: false })
  banned!: boolean;

  @Column({ name: 'banReason', type: 'text', nullable: true })
  banReason!: string | null;

  @Column({ name: 'banExpires', type: 'timestamptz', nullable: true })
  banExpires!: Date | null;

  @CreateDateColumn({ name: 'createdAt', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updatedAt', type: 'timestamptz' })
  updatedAt!: Date;
}
