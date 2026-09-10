import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { esquemaSwaggerSalida } from '../common/swagger/zod-swagger';
import { perfilSchema, usuarioEnListaSchema } from './dto/user.dto';
import { UserRole } from './enums/user-role.enum';
import { UsersService } from './users.service';

@ApiTags('usuarios')
@UseGuards(SessionGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Perfil del usuario de la sesion',
    description:
      'Porta GET /api/me del origen. Devuelve solo los campos declarados en el esquema, no la ' +
      'fila completa menos la contraseña.',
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
}
