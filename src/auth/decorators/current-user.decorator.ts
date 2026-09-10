import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { RequestAutenticado, UsuarioAutenticado } from '../guards/session.guard';

/**
 * Extrae el usuario autenticado del request.
 *
 * Sustituye a la funcion global `auth()` del `utils_helper.php` del origen, que
 * llamaba a `service('request')` para alcanzar el request desde cualquier parte
 * del codigo — incluidos los modelos — y hacia una consulta a la base cada vez
 * que se invocaba.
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
