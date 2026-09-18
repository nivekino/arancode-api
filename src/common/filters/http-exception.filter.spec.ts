import { BadRequestException, HttpException, HttpStatus, type LoggerService } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { HttpExceptionFilter } from './http-exception.filter';
import type { ApiResponse } from '../interfaces/api-response.interface';

type LoggerMock = jest.Mocked<Pick<LoggerService, 'error'>>;

/**
 * Host de Express simulado: captura el cuerpo y el status de la respuesta.
 *
 * `headersSent` y `destroy` existen por la exportacion a Excel (feature #6): una
 * respuesta que ya empezo a escribir el archivo NO admite
 * `response.status().json()`. Por omision `headersSent` es `false`, que es el
 * caso de todos los endpoints que responden JSON.
 */
function crearHost(opciones: { headersSent?: boolean } = {}): {
  host: ArgumentsHost;
  json: jest.Mock<unknown, [ApiResponse]>;
  status: jest.Mock;
  destroy: jest.Mock;
} {
  const json = jest.fn<unknown, [ApiResponse]>();
  const status = jest.fn().mockReturnValue({ json });
  const destroy = jest.fn();
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status, destroy, headersSent: opciones.headersSent ?? false }),
      getRequest: () => ({ method: 'POST', url: '/api/tariffs' }),
    }),
  } as unknown as ArgumentsHost;
  return { host, json, status, destroy };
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
   * La unicidad del codigo la impone la base, no una comprobacion previa: con un
   * SELECT antes del INSERT, dos altas simultaneas pasan las dos validaciones y
   * una revienta con un 500. Esta prueba fija que la violacion de la restriccion
   * se traduce a un 409 con un mensaje que el usuario puede entender.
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

  /**
   * La red de seguridad de la exportacion a Excel (diseño §4.4.3, autorizada por
   * Kevin como D5).
   *
   * Con las cabeceras ya enviadas, `response.status(...).json(...)` no responde un
   * 500: revienta DENTRO del propio filtro (`ERR_HTTP_HEADERS_SENT`) y el cliente
   * se queda con un .xlsx truncado que dice HTTP 200. Ese es el modo de falla
   * caro: Excel abre el archivo con menos filas, el usuario lo corrige y lo vuelve
   * a subir, y el catalogo queda a medias sin que nada haya fallado.
   *
   * Es aditivo y solo entra en una rama que hoy ES un crash, asi que no puede
   * empeorar ningun camino actual de los ~15 endpoints que pasan por aqui.
   */
  it('con las cabeceras ya enviadas registra y destruye la respuesta en vez de intentar escribir JSON', () => {
    const { host, status, destroy } = crearHost({ headersSent: true });

    filtro.catch(new Error('el zip se corto a media escritura'), host);

    expect(status).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('POST /api/tariffs'));
  });
});
