import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard } from '../auth/guards/session.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { UserRole } from '../users/enums/user-role.enum';
import { SearchesService } from './searches.service';

const limiteSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
type LimiteDto = z.infer<typeof limiteSchema>;

const diasSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});
type DiasDto = z.infer<typeof diasSchema>;

/**
 * Bitacora de busquedas. Solo administradores: es informacion agregada de lo que
 * busca todo el mundo.
 *
 * El origen exponia `POST /api/tariffs/search` para ESCRIBIR la bitacora y
 * ningun endpoint para leerla: los 354 registros que trae el volcado nunca se
 * pudieron consultar desde la aplicacion.
 */
@ApiTags('busquedas')
@UseGuards(SessionGuard, RolesGuard)
@Roles(UserRole.Admin)
@Controller('searches')
export class SearchesController {
  constructor(private readonly searches: SearchesService) {}

  @Get('missing')
  @ApiOperation({
    summary: 'Terminos mas buscados que no encontraron nada',
    description:
      'Cada termino de esta lista es un sinonimo que hace falta capturar. Con el esquema del ' +
      'origen la consulta era imposible: no se guardaba el numero de resultados.',
  })
  @ApiResponse({ status: 200, description: 'Terminos sin resultados, por frecuencia' })
  sinResultados(@Query(new ZodValidationPipe(limiteSchema)) consulta: LimiteDto) {
    return this.searches.sinResultados(consulta.limit);
  }

  @Get('top')
  @ApiOperation({ summary: 'Terminos mas buscados, con o sin resultados' })
  @ApiResponse({ status: 200, description: 'Terminos por frecuencia' })
  masBuscados(@Query(new ZodValidationPipe(limiteSchema)) consulta: LimiteDto) {
    return this.searches.masBuscados(consulta.limit);
  }

  @Get('daily')
  @ApiOperation({
    summary: 'Busquedas por dia, para la grafica del tablero',
    description:
      'Rellena los dias sin busquedas con 0: sin eso, la grafica une dos puntos separados por ' +
      'una semana como si fueran consecutivos y la linea miente sobre la tendencia.',
  })
  @ApiResponse({ status: 200, description: 'Serie diaria: total y sin resultados' })
  porDia(@Query(new ZodValidationPipe(diasSchema)) consulta: DiasDto) {
    return this.searches.porDia(consulta.days);
  }
}
