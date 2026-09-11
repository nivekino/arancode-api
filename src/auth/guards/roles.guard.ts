import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_METADATA } from '../decorators/roles.decorator';
import { UserRole } from '../../users/enums/user-role.enum';
import type { Request } from 'express';
import type { UsuarioAutenticado } from './session.guard';

/**
 * Comprueba el rol del usuario contra los que declara `@Roles(...)`.
 *
 * Sin metadato de roles, deja pasar: el guard no decide politica, la lee. Asi un
 * endpoint sin `@Roles` sigue protegido por `SessionGuard` y accesible a
 * cualquier usuario autenticado. La lectura del arancel es asi a proposito.
 *
 * `getAllAndOverride` y no `get`: permite declarar `@Roles` en el controlador
 * completo y afinarlo por metodo. Con `get(ROLES, handler)` el metadato del
 * controlador se ignoraria y un endpoint que se creia de administradores
 * quedaria abierto — un fallo que no rompe ningun test.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rolesRequeridos = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_METADATA,
      [context.getHandler(), context.getClass()],
    );

    if (rolesRequeridos === undefined || rolesRequeridos.length === 0) {
      return true;
    }

    // Se lee de un tipo con `usuario` OPCIONAL, no de `RequestAutenticado`.
    // No es un detalle: `RequestAutenticado` promete que el usuario esta puesto,
    // y con esa promesa el compilador considera imposible la comprobacion de
    // abajo (`no-unnecessary-condition`). Pero en este punto la promesa aun no se
    // ha cumplido — depende de que `SessionGuard` este declarado ANTES en la
    // cadena de `@UseGuards`, que es precisamente lo que se quiere comprobar.
    const request = context.switchToHttp().getRequest<Request & { usuario?: UsuarioAutenticado }>();
    const usuario = request.usuario;

    // `usuario` ausente significa que SessionGuard no corrio antes. Es un error
    // de cableado, no una peticion sin permiso: se rechaza igual, pero el mensaje
    // dice que revisar.
    if (usuario === undefined) {
      throw new ForbiddenException(
        'Sin usuario en la peticion: falta SessionGuard antes de RolesGuard',
      );
    }

    if (!rolesRequeridos.includes(usuario.role)) {
      throw new ForbiddenException('Tu rol no tiene permiso para esta operacion');
    }

    return true;
  }
}
