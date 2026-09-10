import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { RequestAutenticado, UsuarioAutenticado } from '../guards/session.guard';

/**
 * Extrae el usuario autenticado del request.
 *
 * El usuario se toma del request, que ya lo trae resuelto: no se consulta la
 * base aqui. Un helper global que alcanzara el request desde cualquier parte del
 * codigo costaria una consulta por invocacion y volveria imposible saber, leyendo
 * una firma, si un metodo depende o no del usuario.
 *
 * Exige `SessionGuard` antes en la cadena. Sin el, `request.usuario` es
 * `undefined` y el controlador recibe undefined donde su firma dice
 * `UsuarioAutenticado`: es la razon por la que ningun endpoint que use este
 * decorador debe quedar sin guard.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): UsuarioAutenticado => {
    const request = ctx.switchToHttp().getRequest<RequestAutenticado>();
    return request.usuario;
  },
);
