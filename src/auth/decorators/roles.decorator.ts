import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';

export const ROLES_METADATA = 'arancode:roles';

/**
 * Restringe un endpoint a ciertos roles. Requiere `RolesGuard` (que a su vez
 * requiere `SessionGuard` antes, para que haya usuario que comprobar).
 *
 * La autorizacion es OBLIGATORIA en los endpoints de escritura: sin ella,
 * cualquier usuario autenticado podria importar un archivo de Excel que reescribe
 * la tabla de aranceles completa.
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_METADATA, roles);
