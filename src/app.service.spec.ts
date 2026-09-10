import type { DataSource } from 'typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';

type DataSourceMock = jest.Mocked<Pick<DataSource, 'query'>>;

describe('AppService.salud', () => {
  let dataSource: DataSourceMock;
  let servicio: AppService;

  beforeEach(() => {
    dataSource = { query: jest.fn() };
    servicio = new AppService(dataSource as unknown as DataSource);
  });

  /**
   * Comprueba la base de verdad y no devuelve "ok" siempre. Una API que responde
   * 200 sin poder consultar nada pasa el healthcheck del contenedor y falla en la
   * primera peticion real: el orquestador la considera sana y le manda trafico.
   */
  it('reporta la base como up cuando responde el SELECT 1', async () => {
    dataSource.query.mockResolvedValue([{ '?column?': 1 }]);

    const resultado = await servicio.salud();

    expect(resultado).toEqual({
      msg: 'arancode API operativa',
      service: 'arancode-api',
      database: 'up',
    });
  });

  it('reporta la base como down cuando la consulta falla, sin lanzar', async () => {
    dataSource.query.mockRejectedValue(new Error('connection refused'));

    const resultado = await servicio.salud();

    expect(resultado.database).toBe('down');
  });

  /**
   * El estado se reporta en el CUERPO, no como codigo de error: asi el
   * orquestador distingue "el proceso vive" de "el servicio esta completo". Un
   * 503 haria que el contenedor se reiniciara en bucle mientras la base tarda en
   * arrancar, en vez de esperar a que responda.
   */
  it('no propaga el error de la base: devuelve el estado y no lanza', async () => {
    dataSource.query.mockRejectedValue(new Error('x'));

    await expect(servicio.salud()).resolves.toBeDefined();
  });

  /**
   * El mensaje del driver cita la cadena de conexion. Esta respuesta es publica
   * (la consulta el healthcheck sin autenticarse), asi que el motivo no puede
   * viajar en ella.
   */
  it('no incluye el motivo del fallo en la respuesta', async () => {
    dataSource.query.mockRejectedValue(new Error('postgres://usuario:clave@host'));

    const resultado = await servicio.salud();

    expect(JSON.stringify(resultado)).not.toContain('clave');
  });
});

describe('AppController', () => {
  it('delega en AppService.salud y devuelve el resultado sin envolverlo', async () => {
    const servicio = {
      salud: jest.fn().mockResolvedValue({ database: 'up' }),
    } as unknown as jest.Mocked<Pick<AppService, 'salud'>>;
    const controlador = new AppController(servicio as unknown as AppService);

    const resultado = await controlador.salud();

    expect(resultado).toEqual({ database: 'up' });
  });
});
