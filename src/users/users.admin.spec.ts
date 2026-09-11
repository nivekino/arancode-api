import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ROLES_METADATA } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard } from '../auth/guards/session.guard';
import { UserRole } from './enums/user-role.enum';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import type { Auth } from '../auth/auth.config';
import type { Repository } from 'typeorm';
import type { User } from './entities/user.entity';

/**
 * Administracion de usuarios: alta, veto y cambio de rol.
 *
 * La regla que sostiene todo este archivo: **la escritura la hace better-auth,
 * no el repositorio**. Un usuario creado con `repository.save()` queda sin fila
 * en `auth_account`, o sea sin credencial: se crea sin error, aparece en el
 * listado, y no puede iniciar sesion NUNCA. El fallo no se ve al crearlo, se ve
 * cuando la persona intenta entrar.
 */

const CABECERAS = { cookie: 'better-auth.session_token=abc' };

/**
 * El manejador de un endpoint, leido del prototipo.
 *
 * El prototipo se castea a `Record<string, object>` primero: sin eso, la regla
 * `jest/unbound-method` ve una referencia a un metodo separada de su objeto. Aqui
 * no se invoca nada — solo se leen los metadatos que los decoradores dejaron.
 */
function manejador(metodo: keyof UsersController): object {
  const prototipo = UsersController.prototype as unknown as Record<string, object>;
  return prototipo[metodo] ?? UsersController;
}

/** Con que se llamo al mock la primera vez. */
function primerArgumento(mock: jest.Mock): { body?: unknown; headers?: unknown } {
  const llamadas = mock.mock.calls as unknown[][];
  return llamadas[0]?.[0] ?? {};
}

function crearAuth() {
  return {
    api: {
      createUser: jest.fn(),
      banUser: jest.fn(),
      unbanUser: jest.fn(),
      setRole: jest.fn(),
    },
  };
}

function crearRepo() {
  return {
    findOne: jest.fn(),
    find: jest.fn(),
    update: jest.fn(),
  };
}

function crearServicio() {
  const auth = crearAuth();
  const repo = crearRepo();
  const servicio = new UsersService(repo as unknown as Repository<User>, auth as unknown as Auth);
  return { servicio, auth, repo };
}

const USUARIO_CREADO = {
  user: {
    id: 'usr_9',
    name: 'Ana Lopez',
    email: 'ana@ejemplo.mx',
    role: UserRole.Client,
    banned: false,
    createdAt: new Date('2026-09-11T00:00:00.000Z'),
  },
};

describe('UsersService - alta de usuarios', () => {
  /**
   * El criterio 1 completo: el alta pasa por better-auth, que es lo unico que
   * escribe la credencial en `auth_account`.
   */
  it('crea al usuario con better-auth y no escribiendo la tabla', async () => {
    const { servicio, auth, repo } = crearServicio();
    auth.api.createUser.mockResolvedValue(USUARIO_CREADO);

    await servicio.crear(
      {
        name: 'Ana Lopez',
        email: 'ana@ejemplo.mx',
        password: 'una-clave-larga',
        role: UserRole.Client,
        username: null,
      },
      CABECERAS,
    );

    expect(primerArgumento(auth.api.createUser).body).toMatchObject({
      email: 'ana@ejemplo.mx',
      password: 'una-clave-larga',
      name: 'Ana Lopez',
      role: UserRole.Client,
    });
    // Ninguna escritura por el repositorio: es lo que dejaria al usuario sin
    // credencial.
    expect(repo.update).not.toHaveBeenCalled();
  });

  /**
   * Las cabeceras de la peticion tienen que viajar: better-auth comprueba por su
   * cuenta que quien crea sea administrador. Sin ellas responde 401 y el error se
   * lee como un problema de sesion del que da de alta.
   */
  it('reenvia las cabeceras de la peticion para que better-auth vea la sesion', async () => {
    const { servicio, auth } = crearServicio();
    auth.api.createUser.mockResolvedValue(USUARIO_CREADO);

    await servicio.crear(
      {
        name: 'Ana Lopez',
        email: 'ana@ejemplo.mx',
        password: 'una-clave-larga',
        role: UserRole.Client,
        username: null,
      },
      CABECERAS,
    );

    expect(primerArgumento(auth.api.createUser).headers).toBeDefined();
  });

  /**
   * `username` es `input: false` en better-auth, asi que no puede viajar en el
   * alta. Se escribe despues, y eso SI es una columna de presentacion: no toca
   * la credencial.
   */
  it('guarda el username despues del alta, porque better-auth no lo acepta', async () => {
    const { servicio, auth, repo } = crearServicio();
    auth.api.createUser.mockResolvedValue(USUARIO_CREADO);

    await servicio.crear(
      {
        name: 'Ana Lopez',
        email: 'ana@ejemplo.mx',
        password: 'una-clave-larga',
        role: UserRole.Client,
        username: 'alopez',
      },
      CABECERAS,
    );

    expect(repo.update).toHaveBeenCalledWith('usr_9', { username: 'alopez' });
  });

  /**
   * El correo es UNICO en la base. Sin esta traduccion, un correo repetido sale
   * como 500 y quien da de alta no sabe que el problema es el correo.
   */
  it('traduce el correo repetido a un 409 con mensaje de negocio', async () => {
    const { servicio, auth } = crearServicio();
    auth.api.createUser.mockRejectedValue(
      Object.assign(new Error('User already exists'), { status: 'UNPROCESSABLE_ENTITY' }),
    );

    await expect(
      servicio.crear(
        {
          name: 'Ana',
          email: 'ana@ejemplo.mx',
          password: 'una-clave-larga',
          role: UserRole.Client,
          username: null,
        },
        CABECERAS,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  /**
   * El rol se valida contra el enum ANTES de llegar a better-auth: el CHECK
   * `ck_auth_user_role` de la base solo acepta 'admin' o 'client', y un valor
   * fuera de esos dos produce un 23514 que se lee como un error del motor.
   */
  it('rechaza un rol que la base no acepta, antes de llamar a better-auth', async () => {
    const { servicio, auth } = crearServicio();

    await expect(
      servicio.crear(
        {
          name: 'Ana',
          email: 'ana@ejemplo.mx',
          password: 'una-clave-larga',
          role: 'superadmin' as UserRole,
          username: null,
        },
        CABECERAS,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auth.api.createUser).not.toHaveBeenCalled();
  });

  /** El alta no puede devolver la credencial ni nada que no declare el esquema. */
  it('devuelve solo los campos del esquema, sin credencial', async () => {
    const { servicio, auth } = crearServicio();
    auth.api.createUser.mockResolvedValue({
      user: { ...USUARIO_CREADO.user, password: 'no-deberia-salir' },
    });

    const creado = await servicio.crear(
      {
        name: 'Ana Lopez',
        email: 'ana@ejemplo.mx',
        password: 'una-clave-larga',
        role: UserRole.Client,
        username: null,
      },
      CABECERAS,
    );

    expect(creado).not.toHaveProperty('password');
    expect(creado.id).toBe('usr_9');
  });
});

describe('UsersService - veto y rol', () => {
  /**
   * El veto lo aplica better-auth al iniciar sesion. Escribir `banned` a mano
   * funcionaria en la tabla pero no lo haria cumplir en ningun sitio distinto
   * del que lo consulte a proposito.
   */
  it('veta con better-auth, que es quien lo hace cumplir al iniciar sesion', async () => {
    const { servicio, auth, repo } = crearServicio();
    auth.api.banUser.mockResolvedValue(USUARIO_CREADO);

    await servicio.vetar('usr_9', 'Baja de la empresa', CABECERAS);

    expect(primerArgumento(auth.api.banUser).body).toEqual({
      userId: 'usr_9',
      banReason: 'Baja de la empresa',
    });
    expect(primerArgumento(auth.api.banUser).headers).toBeDefined();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('reactivar quita el veto por la misma via', async () => {
    const { servicio, auth } = crearServicio();
    auth.api.unbanUser.mockResolvedValue(USUARIO_CREADO);

    await servicio.reactivar('usr_9', CABECERAS);

    expect(primerArgumento(auth.api.unbanUser).body).toEqual({ userId: 'usr_9' });
  });

  it('cambia el rol con better-auth y rechaza uno que la base no acepta', async () => {
    const { servicio, auth } = crearServicio();
    auth.api.setRole.mockResolvedValue(USUARIO_CREADO);

    await servicio.cambiarRol('usr_9', UserRole.Admin, CABECERAS);
    expect(primerArgumento(auth.api.setRole).body).toEqual({
      userId: 'usr_9',
      role: UserRole.Admin,
    });

    await expect(
      servicio.cambiarRol('usr_9', 'dueño' as UserRole, CABECERAS),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('UsersController - administracion de usuarios', () => {
  /**
   * El criterio 3: un usuario de consulta no puede llegar a ninguna de estas
   * operaciones. Un endpoint de escritura al que se le olvide `@Roles(Admin)`
   * compila, pasa los tests de delegacion y queda abierto.
   */
  it.each([['crear'], ['vetar'], ['reactivar'], ['cambiarRol']] as [keyof UsersController][])(
    'el endpoint %s exige rol de administrador',
    (metodo) => {
      expect(Reflect.getMetadata(ROLES_METADATA, manejador(metodo))).toEqual([UserRole.Admin]);
    },
  );

  /** Sin este orden, `RolesGuard` corre sin usuario y no hay rol que comprobar. */
  it('declara SessionGuard antes de RolesGuard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, UsersController) as unknown[]).toEqual([
      SessionGuard,
      RolesGuard,
    ]);
  });

  /**
   * El criterio 4: el contrato se documenta AQUI porque las rutas del plugin
   * `admin` de better-auth no pasan por el enrutador de NestJS y por eso no
   * aparecen en /api/docs.
   */
  it('cada endpoint de administracion declara su operacion en Swagger', () => {
    for (const metodo of ['crear', 'vetar', 'reactivar', 'cambiarRol'] as const) {
      const operacion = Reflect.getMetadata('swagger/apiOperation', manejador(metodo)) as
        { summary?: string } | undefined;
      expect(operacion?.summary).toEqual(expect.any(String));
    }
  });
});
