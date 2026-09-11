import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import { Repository } from 'typeorm';
import { BETTER_AUTH, type Auth } from '../auth/auth.config';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import type {
  CrearUsuarioDto,
  PerfilDto,
  UsuarioAdministradoDto,
  UsuarioEnListaDto,
} from './dto/user.dto';

/** Cabeceras de la peticion original, tal como las entrega Express. */
export type CabecerasDePeticion = Record<string, string | string[] | undefined>;

/**
 * Usuarios: lectura desde la tabla, ESCRITURA a traves de better-auth.
 *
 * La division no es de estilo. Un usuario creado con `repository.save()` queda
 * sin fila en `auth_account`, o sea sin credencial: se crea sin error, aparece
 * en el listado, y no puede iniciar sesion NUNCA. El fallo no se ve al crearlo;
 * se ve cuando la persona intenta entrar, y para entonces nadie relaciona una
 * cosa con la otra.
 *
 * Lo mismo con `banned`: escribirlo a mano marca la fila, pero quien lo HACE
 * CUMPLIR al iniciar sesion es el plugin `admin` de better-auth. Una bandera que
 * nadie comprueba en el punto de entrada no protege nada.
 *
 * Por eso cada operacion de escritura delega en `auth.api.*` y le reenvia las
 * cabeceras de la peticion: better-auth comprueba por su cuenta que quien la
 * ejecuta sea administrador. Es una segunda barrera sobre `RolesGuard`, no un
 * reemplazo.
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @Inject(BETTER_AUTH)
    private readonly auth: Auth,
  ) {}

  async perfil(id: string): Promise<PerfilDto> {
    // `select` como objeto por columna: en TypeORM 1.x un `string[]` ya no
    // compila. Se enumeran las columnas en vez de traer la entidad completa
    // para que una columna sensible nueva no salga por la API por omision.
    const usuario = await this.users.findOne({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        role: true,
        emailVerified: true,
        createdAt: true,
      },
    });

    if (!usuario) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return {
      id: usuario.id,
      name: usuario.name,
      email: usuario.email,
      username: usuario.username,
      role: usuario.role,
      emailVerified: usuario.emailVerified,
      createdAt: usuario.createdAt,
    };
  }

  /**
   * Da de alta un usuario con su credencial.
   *
   * El `username` se escribe DESPUES del alta y no dentro de ella: es un campo
   * `input: false` en better-auth (nadie puede reclamar el username de otro al
   * registrarse), asi que la libreria no lo acepta en el cuerpo. Escribirlo
   * aparte es seguro porque es una columna de presentacion — no toca la
   * credencial.
   */
  async crear(
    dto: CrearUsuarioDto,
    cabeceras: CabecerasDePeticion,
  ): Promise<UsuarioAdministradoDto> {
    this.exigirRolConocido(dto.role);

    const resultado = await this.conErroresTraducidos(() =>
      this.auth.api.createUser({
        body: {
          email: dto.email,
          password: dto.password,
          name: dto.name,
          // El tipo que declara el plugin `admin` es su juego de roles POR
          // OMISION ('user' | 'admin'). Los de este dominio se configuran en
          // auth.config.ts (`defaultRole: client`, `adminRoles: [admin]`) y la
          // libreria los acepta en ejecucion: su esquema de cuerpo es z.string().
          // La autoridad sobre que rol es valido es el CHECK ck_auth_user_role
          // de la base, y `exigirRolConocido` lo comprueba antes de llegar aqui.
          role: dto.role as unknown as 'admin',
        },
        headers: fromNodeHeaders(cabeceras),
      }),
    );

    const creado = this.aUsuarioAdministrado(resultado.user);

    if (dto.username) {
      await this.users.update(creado.id, { username: dto.username });
      creado.username = dto.username;
    }

    return creado;
  }

  /**
   * Veta a un usuario. Lo hace cumplir better-auth al iniciar sesion, que es lo
   * que hace que el veto sea inmediato y no dependa de que alguien consulte la
   * columna en cada punto de entrada.
   */
  async vetar(
    id: string,
    motivo: string | undefined,
    cabeceras: CabecerasDePeticion,
  ): Promise<UsuarioAdministradoDto> {
    const resultado = await this.conErroresTraducidos(() =>
      this.auth.api.banUser({
        body: { userId: id, banReason: motivo },
        headers: fromNodeHeaders(cabeceras),
      }),
    );
    return this.aUsuarioAdministrado(resultado.user);
  }

  /** Quita el veto por la misma via que lo puso. */
  async reactivar(id: string, cabeceras: CabecerasDePeticion): Promise<UsuarioAdministradoDto> {
    const resultado = await this.conErroresTraducidos(() =>
      this.auth.api.unbanUser({
        body: { userId: id },
        headers: fromNodeHeaders(cabeceras),
      }),
    );
    return this.aUsuarioAdministrado(resultado.user);
  }

  /** Cambia el rol. El valor se valida contra el enum ANTES de salir de aqui. */
  async cambiarRol(
    id: string,
    rol: UserRole,
    cabeceras: CabecerasDePeticion,
  ): Promise<UsuarioAdministradoDto> {
    this.exigirRolConocido(rol);

    const resultado = await this.conErroresTraducidos(() =>
      this.auth.api.setRole({
        // Mismo motivo que en `crear`: el tipo del plugin son sus roles por
        // omision, no los de este dominio.
        body: { userId: id, role: rol as unknown as 'admin' },
        headers: fromNodeHeaders(cabeceras),
      }),
    );
    return this.aUsuarioAdministrado(resultado.user);
  }

  /**
   * El CHECK `ck_auth_user_role` de la base solo acepta 'admin' o 'client'. Un
   * valor fuera de esos dos llega hasta PostgreSQL y vuelve como un 23514, que
   * se lee como un error del motor y no como "ese rol no existe".
   *
   * El esquema de zod ya lo valida en el borde; esto cubre las llamadas que no
   * pasan por el pipe, que son las que nadie recuerda.
   */
  private exigirRolConocido(rol: UserRole): void {
    if (!Object.values(UserRole).includes(rol)) {
      throw new BadRequestException(
        `El rol "${rol}" no existe. Los roles validos son: ${Object.values(UserRole).join(', ')}.`,
      );
    }
  }

  /**
   * Traduce el "ya existe" de better-auth a un 409 con mensaje de negocio.
   *
   * Sin esto, dar de alta un correo repetido responde 500 y quien lo intenta no
   * sabe que el problema es el correo. Cualquier otro error se relanza tal cual:
   * el filtro global decide como se ve, y aqui no se adivina.
   */
  private async conErroresTraducidos<T>(operacion: () => Promise<T>): Promise<T> {
    try {
      return await operacion();
    } catch (error) {
      if (esUsuarioDuplicado(error)) {
        throw new ConflictException('Ya existe un usuario con ese correo.');
      }
      throw error;
    }
  }

  /**
   * Deja el usuario en la forma que declara el esquema.
   *
   * Se enumera campo por campo, no se copia el objeto: better-auth devuelve la
   * fila completa, y copiarla haria salir por la API cualquier columna que la
   * libreria agregue en una version futura.
   */
  private aUsuarioAdministrado(usuario: unknown): UsuarioAdministradoDto {
    const u = usuario as {
      id: string;
      name: string;
      email: string;
      username?: string | null;
      role?: string | null;
      banned?: boolean | null;
      banReason?: string | null;
    };

    return {
      id: u.id,
      name: u.name,
      email: u.email,
      username: u.username ?? null,
      role: u.role === UserRole.Admin ? UserRole.Admin : UserRole.Client,
      banned: u.banned ?? false,
      banReason: u.banReason ?? null,
    };
  }

  async listar(): Promise<UsuarioEnListaDto[]> {
    const usuarios = await this.users.find({
      select: {
        id: true,
        name: true,
        username: true,
        role: true,
        banned: true,
        createdAt: true,
      },
      order: { name: 'ASC' },
    });

    return usuarios.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      role: u.role,
      banned: u.banned,
      createdAt: u.createdAt,
    }));
  }
}

/**
 * Si el error de better-auth es "ese usuario ya existe".
 *
 * Se mira el mensaje Y el codigo porque la libreria no expone una constante
 * estable para esto: con solo el codigo, un cambio de version lo convierte en
 * 500; con solo el mensaje, una traduccion lo haria. Los dos juntos fallan por
 * separado, no a la vez.
 */
function esUsuarioDuplicado(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const estado = (error as { status?: unknown }).status;
  const mensaje = error.message.toLowerCase();
  return (
    mensaje.includes('already exists') ||
    mensaje.includes('user already') ||
    estado === 'UNPROCESSABLE_ENTITY'
  );
}
