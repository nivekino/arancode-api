import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import type { Request, Response } from 'express';
import { QueryFailedError } from 'typeorm';
import { APP_LOGGER } from '../logger/logger.tokens';
import { ApiResponse } from '../interfaces/api-response.interface';

/**
 * Estrecha una excepcion a un error de consulta de TypeORM.
 *
 * `QueryFailedError` es generico, y un `instanceof` en linea lo estrecha a
 * `QueryFailedError<any>`: pasarlo a un metodo tipado dispara
 * `no-unsafe-argument` — el `any` viajaria sin que nadie lo note. Este predicado
 * declara el tipo estrechado de forma explicita y acota el `any` a una linea.
 */
function esErrorDeConsulta(exception: unknown): exception is QueryFailedError {
  return exception instanceof QueryFailedError;
}

/**
 * Filtro global que estandariza los errores como
 * `{ statusCode, message, resource?, isError: true }` y los registra.
 *
 * Seguridad de datos: solo se registran metodo, ruta, status y mensaje. NUNCA el
 * cuerpo de la peticion (puede traer una contraseña), ni las cabeceras (la cookie
 * de sesion), ni AUTH_SECRET, ni la cadena de conexion. El mensaje interno de una
 * excepcion no controlada — sobre todo del driver de PostgreSQL, que cita el
 * valor de la fila que fallo — va UNICAMENTE al log; al cliente le llega siempre
 * el literal generico.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(
    @Inject(APP_LOGGER)
    private readonly logger: LoggerService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const { statusCode, message, resource, mensajeInterno } = this.clasificar(exception);

    const body: ApiResponse = {
      statusCode,
      message,
      resource,
      isError: true,
    };

    this.logger.error(`${request.method} ${request.url} -> ${statusCode}: ${mensajeInterno}`);

    // Cabeceras ya enviadas: la respuesta empezo a escribirse (hoy, la
    // exportacion a Excel) y este formato de error YA NO EXISTE para ella.
    // `status().json()` aqui no responde un 500: revienta dentro del propio
    // filtro (ERR_HTTP_HEADERS_SENT) y el cliente se queda con un archivo
    // truncado que dice HTTP 200 — un .xlsx que Excel ABRE con menos filas. Se
    // aborta la conexion para que la transferencia se vea incompleta, que es lo
    // unico que queda por decir despues del primer byte. El error ya se registro
    // arriba.
    if (response.headersSent) {
      response.destroy();
      return;
    }

    response.status(statusCode).json(body);
  }

  /**
   * Tabla de decision de cuatro ramas: `HttpException`, error de restriccion de
   * PostgreSQL, `Error` no controlado y cualquier otro valor lanzado.
   */
  private clasificar(exception: unknown): {
    statusCode: number;
    message: string;
    resource?: unknown;
    mensajeInterno: string;
  } {
    if (exception instanceof HttpException) {
      return this.deHttpException(exception);
    }

    if (esErrorDeConsulta(exception)) {
      return this.deQueryFailed(exception);
    }

    if (exception instanceof Error) {
      // El message real del Error NUNCA sale por la respuesta: solo al log.
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Error interno del servidor',
        mensajeInterno: exception.message,
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Error interno del servidor',
      mensajeInterno: 'Se lanzo un valor que no es Error',
    };
  }

  private deHttpException(exception: HttpException): {
    statusCode: number;
    message: string;
    resource?: unknown;
    mensajeInterno: string;
  } {
    const statusCode = exception.getStatus();
    const res = exception.getResponse();

    if (typeof res === 'string') {
      return { statusCode, message: res, mensajeInterno: res };
    }

    if (typeof res === 'object' && 'message' in res) {
      const { message: detalle } = res;
      if (Array.isArray(detalle)) {
        // Detalle de validacion: los mensajes de zod nombran el campo y la
        // restriccion, no el valor recibido (ver ZodValidationPipe).
        return {
          statusCode,
          message: 'Validacion fallida',
          resource: { errors: detalle },
          mensajeInterno: 'Validacion fallida',
        };
      }
      const message = typeof detalle === 'string' ? detalle : exception.message;
      return { statusCode, message, mensajeInterno: message };
    }

    return { statusCode, message: exception.message, mensajeInterno: exception.message };
  }

  /**
   * Errores de restriccion de PostgreSQL traducidos a un 409 con mensaje de
   * negocio.
   *
   * Existe por un caso concreto de este dominio: `uq_tariffs_code`. La unicidad
   * del codigo la garantiza la BASE, no una comprobacion previa en el
   * controlador: un SELECT antes del INSERT no protege contra dos altas
   * simultaneas. Sin esta rama el usuario veria un 500 generico en vez de "ese
   * codigo ya existe".
   *
   * El `driverError` trae el nombre de la restriccion y, con el, el detalle de la
   * fila. Se usa el NOMBRE para elegir el mensaje y el detalle se queda en el log.
   */
  private deQueryFailed(exception: QueryFailedError): {
    statusCode: number;
    message: string;
    mensajeInterno: string;
  } {
    const driver = exception.driverError as { code?: string; constraint?: string } | undefined;
    const codigo = driver?.code;
    const restriccion = driver?.constraint;

    const mensajesPorRestriccion: Record<string, string> = {
      uq_tariffs_code: 'Ya existe un arancel con ese codigo.',
      uq_synonyms_tariff_desc: 'Ese sinonimo ya esta registrado en el arancel.',
      uq_auth_user_email: 'Ya existe un usuario con ese correo.',
      uq_auth_user_username: 'Ya existe un usuario con ese nombre de usuario.',
    };

    // 23505 = unique_violation, 23503 = foreign_key_violation, 23514 = check_violation.
    if (codigo === '23505') {
      return {
        statusCode: HttpStatus.CONFLICT,
        message:
          (restriccion !== undefined ? mensajesPorRestriccion[restriccion] : undefined) ??
          'El registro duplica un valor que debe ser unico.',
        mensajeInterno: `unique_violation ${restriccion ?? '(sin nombre)'}`,
      };
    }
    if (codigo === '23503') {
      return {
        statusCode: HttpStatus.CONFLICT,
        message: 'El registro hace referencia a otro que no existe.',
        mensajeInterno: `foreign_key_violation ${restriccion ?? '(sin nombre)'}`,
      };
    }
    if (codigo === '23514') {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'El registro no cumple una restriccion del esquema.',
        mensajeInterno: `check_violation ${restriccion ?? '(sin nombre)'}`,
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Error interno del servidor',
      mensajeInterno: `QueryFailedError ${codigo ?? '(sin codigo)'}: ${exception.message}`,
    };
  }
}
