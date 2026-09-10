import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { BETTER_AUTH, type Auth } from '../auth.config';
import { UserRole } from '../../users/enums/user-role.enum';

/**
 * Usuario autenticado tal como lo deja este guard en el request. Es un
 * subconjunto de lo que devuelve better-auth: solo lo que los controladores
 * usan.
 */
export interface UsuarioAutenticado {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface RequestAutenticado extends Request {
  usuario: UsuarioAutenticado;
}

/**
 * Guard de sesion. Sustituye a `JwtAuthFilter` del origen.
 *
 * El filtro del origen hacia nueve cosas en cada peticion: decodificar el token,
 * validar iss/aud, leer la sesion, comprobar revocacion, tope absoluto,
 * inactividad y `token_version`, escribir `last_seen`, y **emitir un token nuevo
 * que devolvia en la cabecera `X-New-Token`** para que el front lo reemplazara.
 * Ese ultimo punto era el mas fragil: si el front no leia la cabecera en alguna
 * peticion, el token se quedaba atras y la sesion moria antes de tiempo.
 *
 * Aqui todo eso lo hace `auth.api.getSession`, con cookie en vez de token: el
 * navegador la manda y la renueva sin que el front participe.
 *
 * Se usa `usuario` (no `user`) como propiedad del request a proposito: `user` ya
 * lo declara `@types/passport` como `Express.User | undefined`, y sobreescribirlo
 * obliga a una declaracion global o a un cast.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(BETTER_AUTH)
    private readonly auth: Auth,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestAutenticado>();

    // `fromNodeHeaders` convierte las cabeceras de Node al `Headers` web que
    // espera la API de better-auth. Pasar `request.headers` directo compila
    // (es un objeto) y devuelve siempre `null`: la sesion nunca se encuentra y
    // todo responde 401 sin ninguna pista de por que.
    const sesion = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });

    if (!sesion) {
      throw new UnauthorizedException('Sesion ausente o expirada');
    }

    request.usuario = {
      id: sesion.user.id,
      email: sesion.user.email,
      name: sesion.user.name,
      // `role` viene del plugin `admin` y es `string | null | undefined` en su
      // tipo. El CHECK de la base garantiza el dominio, pero el tipo no: se
      // normaliza aqui para que los controladores comparen contra el enum.
      role: sesion.user.role === UserRole.Admin ? UserRole.Admin : UserRole.Client,
    };

    return true;
  }
}
