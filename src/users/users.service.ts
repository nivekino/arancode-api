import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import type { PerfilDto, UsuarioEnListaDto } from './dto/user.dto';

/**
 * Lectura de usuarios. Las ALTAS, los cambios de contraseña y el veto los hace
 * better-auth por su handler (`/api/auth/*` y las rutas del plugin `admin`):
 * crear un usuario con `repository.save()` dejaria la tabla `auth_account` sin
 * su credencial, y el usuario no podria iniciar sesion nunca — sin ningun error
 * visible al crearlo.
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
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
