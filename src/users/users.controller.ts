import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { esquemaSwagger, esquemaSwaggerSalida } from '../common/swagger/zod-swagger';
import {
  cambiarRolSchema,
  crearUsuarioSchema,
  perfilSchema,
  usuarioAdministradoSchema,
  usuarioEnListaSchema,
  vetarUsuarioSchema,
  type CambiarRolDto,
  type CrearUsuarioDto,
  type VetarUsuarioDto,
} from './dto/user.dto';
import { UserRole } from './enums/user-role.enum';
import { UsersService } from './users.service';

/**
 * Usuarios.
 *
 * ⚠️ **Por que estos endpoints existen si better-auth ya trae los suyos.** El
 * plugin `admin` publica `/api/auth/admin/create-user`, `ban-user` y `set-role`,
 * pero esas rutas las sirve el handler de better-auth como middleware de
 * Express: **no pasan por el enrutador de NestJS y por eso no aparecen en
 * `/api/docs`**. Un contrato que no esta escrito en ningun lado es un contrato
 * que cada consumidor adivina.
 *
 * Estos endpoints son una fachada delgada: validan con zod, documentan en
 * Swagger, y delegan en `auth.api.*` reenviando las cabeceras. No reimplementan
 * nada — escribir el usuario a mano lo dejaria sin credencial.
 */
@ApiTags('usuarios')
@UseGuards(SessionGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Perfil del usuario de la sesion',
    description:
      'Devuelve solo los campos declarados en el esquema, no la fila completa menos la ' +
      'contraseña.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(perfilSchema) })
  @ApiResponse({ status: 401, description: 'Sesion ausente o expirada' })
  perfil(@CurrentUser() usuario: UsuarioAutenticado) {
    return this.users.perfil(usuario.id);
  }

  @Get()
  @Roles(UserRole.Admin)
  @ApiOperation({ summary: 'Lista de usuarios, sin correos' })
  @ApiResponse({
    status: 200,
    schema: { type: 'array', items: esquemaSwaggerSalida(usuarioEnListaSchema) },
  })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  listar() {
    return this.users.listar();
  }

  @Post()
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Da de alta un usuario con su credencial',
    description:
      'El alta la ejecuta better-auth, que es lo unico que escribe la credencial en auth_account. ' +
      'Un usuario creado escribiendo la tabla directamente se crea sin error, aparece en el listado ' +
      'y no puede iniciar sesion nunca. La contraseña viaja solo en esta peticion: no sale en la ' +
      'respuesta ni en ningun log.',
  })
  @ApiBody({ schema: esquemaSwagger(crearUsuarioSchema) })
  @ApiResponse({ status: 201, schema: esquemaSwaggerSalida(usuarioAdministradoSchema) })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  @ApiResponse({ status: 409, description: 'Ya existe un usuario con ese correo' })
  crear(
    @Body(new ZodValidationPipe(crearUsuarioSchema)) dto: CrearUsuarioDto,
    @Req() peticion: Request,
  ) {
    return this.users.crear(dto, peticion.headers);
  }

  @Post(':id/ban')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Veta a un usuario',
    description:
      'El veto lo hace cumplir better-auth al iniciar sesion, asi que es inmediato: la sesion que ' +
      'el usuario ya tenga deja de renovarse y no puede volver a entrar. Escribir la columna a mano ' +
      'marcaria la fila sin que nada lo comprobara en el punto de entrada.',
  })
  @ApiBody({ schema: esquemaSwagger(vetarUsuarioSchema) })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(usuarioAdministradoSchema) })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  vetar(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(vetarUsuarioSchema)) dto: VetarUsuarioDto,
    @Req() peticion: Request,
  ) {
    return this.users.vetar(id, dto.banReason, peticion.headers);
  }

  @Delete(':id/ban')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Reactiva a un usuario vetado',
    description: 'Quita el veto por la misma via que lo puso.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(usuarioAdministradoSchema) })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  reactivar(@Param('id') id: string, @Req() peticion: Request) {
    return this.users.reactivar(id, peticion.headers);
  }

  @Patch(':id/role')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Cambia el rol de un usuario',
    description:
      'Solo admite los roles que acepta el CHECK ck_auth_user_role de la base (admin, client). ' +
      'Cualquier otro valor llegaria a PostgreSQL y volveria como un 23514, que se lee como un ' +
      'error del motor y no como "ese rol no existe".',
  })
  @ApiBody({ schema: esquemaSwagger(cambiarRolSchema) })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(usuarioAdministradoSchema) })
  @ApiResponse({ status: 400, description: 'Rol desconocido' })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  cambiarRol(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cambiarRolSchema)) dto: CambiarRolDto,
    @Req() peticion: Request,
  ) {
    return this.users.cambiarRol(id, dto.role, peticion.headers);
  }
}
