import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import type { Auth } from '../auth.config';
import { SessionGuard, type RequestAutenticado } from './session.guard';

/** Cabeceras de Node tal como llegan al guard, con la cookie de sesion. */
const cabeceras = { cookie: 'arancode.session_token=abc', host: 'localhost:3000' };

function crearContexto(request: Partial<RequestAutenticado>): {
  contexto: ExecutionContext;
  request: Partial<RequestAutenticado>;
} {
  const contexto = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { contexto, request };
}

/**
 * `auth.api.getSession` mockeado. Se tipa con `jest.Mocked<...>` y no con
 * `as jest.Mock`: el linter estricto rechaza el acceso inseguro, y un mock sin
 * tipo deja pasar un cambio de firma sin que ningun test lo note.
 */
type GetSessionMock = jest.Mock<Promise<unknown>, [{ headers: Headers }]>;

function crearAuth(sesion: unknown): { auth: Auth; getSession: GetSessionMock } {
  // El mock se tipa con su firma: sin los parametros declarados,
  // `mock.calls[0][0]` es `any` y el linter estricto marca el acceso.
  const getSession: GetSessionMock = jest.fn<Promise<unknown>, [{ headers: Headers }]>(() =>
    Promise.resolve(sesion),
  );
  const auth = { api: { getSession } } as unknown as Auth;
  return { auth, getSession };
}

describe('SessionGuard', () => {
  it('deja pasar y pone el usuario en el request cuando hay sesion', async () => {
    const { auth } = crearAuth({
      user: { id: 'usr_1', email: 'a@b.com', name: 'Ana', role: 'admin' },
    });
    const { contexto, request } = crearContexto({ headers: cabeceras });

    const resultado = await new SessionGuard(auth).canActivate(contexto);

    expect(resultado).toBe(true);
    expect(request.usuario).toEqual({
      id: 'usr_1',
      email: 'a@b.com',
      name: 'Ana',
      role: UserRole.Admin,
    });
  });

  it('lanza 401 cuando better-auth no encuentra sesion', async () => {
    const { auth } = crearAuth(null);
    const { contexto } = crearContexto({ headers: cabeceras });

    await expect(new SessionGuard(auth).canActivate(contexto)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  /**
   * Es el error de integracion que no falla al compilar: pasar
   * `request.headers` (un objeto plano de Node) donde better-auth espera un
   * `Headers` web. La sesion nunca se encuentra y TODO responde 401 sin ninguna
   * pista de por que. La prueba fija que se convierte con `fromNodeHeaders`,
   * comprobando que lo recibido es un `Headers` de verdad.
   */
  it('convierte las cabeceras de Node al Headers web que espera better-auth', async () => {
    const { auth, getSession } = crearAuth({
      user: { id: 'usr_1', email: 'a@b.com', name: 'Ana', role: 'client' },
    });
    const { contexto } = crearContexto({ headers: cabeceras });

    await new SessionGuard(auth).canActivate(contexto);

    const argumento = getSession.mock.calls[0]?.[0];
    expect(argumento?.headers).toBeInstanceOf(Headers);
  });

  it('normaliza a client cualquier rol que no sea exactamente admin', async () => {
    // `role` viene del plugin admin como `string | null | undefined`. Un valor
    // inesperado NO debe interpretarse como privilegio.
    const { auth } = crearAuth({
      user: { id: 'usr_9', email: 'x@y.com', name: 'X', role: 'superadmin' },
    });
    const { contexto, request } = crearContexto({ headers: cabeceras });

    await new SessionGuard(auth).canActivate(contexto);

    expect(request.usuario?.role).toBe(UserRole.Client);
  });

  it('normaliza a client cuando el rol viene nulo', async () => {
    const { auth } = crearAuth({
      user: { id: 'usr_9', email: 'x@y.com', name: 'X', role: null },
    });
    const { contexto, request } = crearContexto({ headers: cabeceras });

    await new SessionGuard(auth).canActivate(contexto);

    expect(request.usuario?.role).toBe(UserRole.Client);
  });
});
