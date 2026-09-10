import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { ResponseInterceptor } from './response.interceptor';

function crearContexto(statusCode: number): ExecutionContext {
  return {
    switchToHttp: () => ({ getResponse: () => ({ statusCode }) }),
  } as unknown as ExecutionContext;
}

describe('ResponseInterceptor', () => {
  it('envuelve la respuesta como { statusCode, message: "OK", resource, isError: false }', async () => {
    const interceptor = new ResponseInterceptor<{ id: string }>();
    const next: CallHandler<{ id: string }> = { handle: () => of({ id: '1' }) };

    const resultado = await lastValueFrom(interceptor.intercept(crearContexto(200), next));

    expect(resultado).toEqual({
      statusCode: 200,
      message: 'OK',
      resource: { id: '1' },
      isError: false,
    });
  });

  it('toma el statusCode de la respuesta HTTP y no un 200 fijo', () => {
    // Un @HttpCode(201) en el controlador tiene que reflejarse en el envoltorio:
    // con un 200 fijo, el cuerpo diria 200 mientras la cabecera dice 201.
    const interceptor = new ResponseInterceptor<null>();
    const next: CallHandler<null> = { handle: () => of(null) };

    return lastValueFrom(interceptor.intercept(crearContexto(201), next)).then((r) => {
      expect(r.statusCode).toBe(201);
    });
  });

  it('deja resource en null cuando el controlador no devuelve nada, sin inventar un objeto', async () => {
    const interceptor = new ResponseInterceptor<null>();
    const next: CallHandler<null> = { handle: () => of(null) };

    const resultado = await lastValueFrom(interceptor.intercept(crearContexto(200), next));

    expect(resultado.resource).toBeNull();
  });

  /**
   * Es el acoplamiento que produce la doble envoltura: si un controlador
   * devolviera su propio `{ status, data }`, ese objeto entra completo en
   * `resource`. La prueba no lo arregla — lo fija, para que quien lea el
   * comportamiento entienda por que los controladores devuelven su DTO desnudo.
   */
  it('envuelve tal cual lo que el controlador devuelva, incluido un envoltorio propio', async () => {
    const interceptor = new ResponseInterceptor<{ status: number; data: string }>();
    const next: CallHandler<{ status: number; data: string }> = {
      handle: () => of({ status: 200, data: 'x' }),
    };

    const resultado = await lastValueFrom(interceptor.intercept(crearContexto(200), next));

    expect(resultado.resource).toEqual({ status: 200, data: 'x' });
  });
});
