import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';
import { esquemaSwaggerSalida } from './common/swagger/zod-swagger';
import { saludSchema } from './app/dto/health.dto';

@ApiTags('estado')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({ summary: 'Estado de la API y de su conexion a PostgreSQL' })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(saludSchema) })
  salud() {
    return this.appService.salud();
  }
}
