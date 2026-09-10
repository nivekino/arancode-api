import { BadRequestException, HttpException, HttpStatus, type LoggerService } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { HttpExceptionFilter } from './http-exception.filter';
import type { ApiResponse } from '../interfaces/api-response.interface';

type LoggerMock = jest.Mocked<Pick<LoggerService, 'error'>>;

/** Host de Express simulado: captura el cuerpo y el status de la respuesta. */
function crearHost(): {
  host: ArgumentsHost;
  json: jest.Mock<unknown, [ApiResponse]>;
  status: jest.Mock;
} {
  const json = jest.fn<unknown, [ApiResponse]>();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'POST', url: '/api/tariffs' }),
    }),
  } as unknown as ArgumentsHost;
  return { host, json, status };
}

/**
 * `QueryFailedError` con el `driverError` que produce el driver `pg`. Es el
 * objeto real: el codigo de PostgreSQL y el nombre de la restriccion son lo que
 * el filtro usa para decidir.
 */
function errorDePostgres(code: string, constraint: string, detail: string): QueryFailedError {
  const error = new QueryFailedError('INSERT INTO tariffs ...', [], new Error(detail));
  Object.assign(error, { driverError: { code, constraint, detail } });
  return error;
}

describe('HttpExceptionFilter', () => {
  let logger: LoggerMock;
  let filtro: HttpExceptionFilter;

  beforeEach(() => {
    logger = { error: jest.fn() };
    filtro = new HttpExceptionFilter(logger as unknown as LoggerService);
  });

  it('estandariza una HttpException con cuerpo de texto como { statusCode, message, isError: true }', () => {
    const { host, json, status } = crearHost();
    filtro.catch(new HttpException('Arancel no encontrado', HttpStatus.NOT_FOUND), host);

    expect(json).toHaveBeenCalledWith({
      statusCode: 404,
      message: 'Arancel no encontrado',
      resource: undefined,
      isError: true,
    });
    expect(status).toHaveBeenCalledWith(404);
  });

  it('mueve el detalle de validacion a resource.errors y deja un message generico', () => {
    const { host, json } = crearHost();
    const detalle = [{ campo: 'code', motivo: 'El codigo es obligatorio' }];
    filtro.catch(new BadRequestException({ message: detalle }), host);

    expect(json).toHaveBeenCalledWith({
      statusCode: 400,
      message: 'Validacion fallida',
      resource: { errors: detalle },
      isError: true,
    });
  });

  /**
   * El origen validaba la unicidad del codigo en el controlador con
   * `is_unique[tariffs.code]`, que hace un SELECT antes del INSERT: dos altas
   * simultaneas pasaban las dos validaciones y una reventaba con un 500. Esta
   * prueba fija que la violacion de la restriccion se traduce a un 409 con un
   * mensaje que el usuario puede entender.
   */
  it('traduce la violacion de uq_tariffs_code a un 409 con mensaje de negocio', () => {
    const { host, json } = crearHost();
    filtro.catch(
      errorDePostgres('23505', 'uq_tariffs_code', 'Key (code)=(01.01) already exists.'),
      host,
    );

    expect(json).toHaveBeenCalledWith({
      statusCode: 409,
      message: 'Ya existe un arancel con ese codigo.',
      resource: undefined,
      isError: true,
    });
  });

  it('traduce una violacion de llave foranea a un 409', () => {
    const { host, json } = crearHost();
    filtro.catch(errorDePostgres('23503', 'fk_synonyms_tariff', 'detalle'), host);

    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409, isError: true }));
  });

  it('traduce una violacion de CHECK a un 400', () => {
    const { host, json } = crearHost();
    filtro.catch(errorDePostgres('23514', 'ck_tariffs_level', 'detalle'), host);

    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, isError: true }));
  });

  it('usa un mensaje generico para una restriccion unica que no esta en la tabla de mensajes', () => {
    const { host, json } = crearHost();
    filtro.catch(errorDePostgres('23505', 'uq_no_registrada', 'detalle'), host);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'El registro duplica un valor que debe ser unico.',
      }),
    );
  });

  /**
   * El mensaje del driver de PostgreSQL cita el VALOR de la fila que fallo
   * ("Key (code)=(01.01) already exists"). Al cliente no le puede llegar: en otra
   * tabla ese valor podria ser un dato de una persona.
   */
  it('no devuelve al cliente el mensaje interno de un error de PostgreSQL desconocido', () => {
    const { host, json } = crearHost();
    filtro.catch(errorDePostgres('42P01', 'ninguna', 'relation "secreta" does not exist'), host);

    const cuerpo = json.mock.calls[0]?.[0];
    expect(cuerpo?.message).toBe('Error interno del servidor');
  });

  it('registra en el log el detalle interno que no devuelve al cliente', () => {
    const { host } = crearHost();
    filtro.catch(errorDePostgres('42P01', 'ninguna', 'relation "secreta" does not exist'), host);

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('POST /api/tariffs -> 500'));
  });

  it('no devuelve al cliente el message de un Error no controlado', () => {
    const { host, json } = crearHost();
    filtro.catch(new Error('conexion a postgres://usuario:clave@host fallida'), host);

    const cuerpo = json.mock.calls[0]?.[0];
    expect(cuerpo?.message).toBe('Error interno del servidor');
  });

  it('responde 500 cuando se lanza un valor que no es un Error', () => {
    const { host, json } = crearHost();
    filtro.catch('una cadena suelta', host);

    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500, isError: true }));
  });
});
