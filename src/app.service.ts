import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { SaludDto } from './app/dto/health.dto';

@Injectable()
export class AppService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Estado de la API.
   *
   * Comprueba la base con un `SELECT 1` en vez de devolver siempre "ok": una API
   * que responde 200 sin poder consultar nada pasa el healthcheck del contenedor
   * y falla en la primera peticion real. El estado se reporta en el cuerpo y NO
   * como codigo de error, para que el orquestador distinga "el proceso vive" de
   * "el servicio esta completo".
   */
  async salud(): Promise<SaludDto> {
    return {
      msg: 'arancode API operativa',
      service: 'arancode-api',
      database: (await this.baseResponde()) ? 'up' : 'down',
    };
  }

  /**
   * `SELECT 1` contra PostgreSQL.
   *
   * El motivo del fallo NO se propaga: el error del driver cita la cadena de
   * conexion, y esta respuesta es publica. Se traduce a un booleano aqui, que es
   * todo lo que el healthcheck necesita saber.
   */
  private async baseResponde(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}
