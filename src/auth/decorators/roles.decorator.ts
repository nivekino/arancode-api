import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';

export const ROLES_METADATA = 'arancode:roles';

/**
 * Restringe un endpoint a ciertos roles. Requiere `RolesGuard` (que a su vez
 * requiere `SessionGuard` antes, para que haya usuario que comprobar).
 *
 * El origen NO tenia autorizacion: `role_id` viajaba en el token y en ningun
 * punto se comprobaba. Cualquier usuario autenticado podia importar un archivo
 * de Excel que reescribe la tabla de aranceles.
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_METADATA, roles);
