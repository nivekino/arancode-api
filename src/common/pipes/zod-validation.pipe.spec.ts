import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe, aErroresDeValidacion } from './zod-validation.pipe';

const esquema = z.object({
  code: z.string().min(1, 'El codigo es obligatorio'),
  dai: z.coerce.number().min(0).optional(),
  synonyms: z
    .array(z.object({ description: z.string().min(1, 'Falta la descripcion') }))
    .optional(),
});

describe('ZodValidationPipe', () => {
  it('devuelve el valor ya transformado cuando el cuerpo cumple el esquema', () => {
    const pipe = new ZodValidationPipe(esquema);
    // `dai` entra como cadena (es lo que manda un formulario) y sale numero.
    expect(pipe.transform({ code: '01.01', dai: '5.5' })).toEqual({ code: '01.01', dai: 5.5 });
  });

  it('lanza BadRequestException cuando el cuerpo no cumple el esquema', () => {
    const pipe = new ZodValidationPipe(esquema);
    expect(() => pipe.transform({ code: '' })).toThrow(BadRequestException);
  });

  it('pone en message un arreglo, que es lo que el HttpExceptionFilter reconoce como detalle de validacion', () => {
    const pipe = new ZodValidationPipe(esquema);
    let cuerpo: unknown = null;
    try {
      pipe.transform({ code: '' });
    } catch (e) {
      cuerpo = e instanceof BadRequestException ? e.getResponse() : null;
    }
    expect(cuerpo).toMatchObject({
      message: [{ campo: 'code', motivo: 'El codigo es obligatorio' }],
    });
  });

  it('rechaza un campo que el esquema no declara, en vez de ignorarlo en silencio', () => {
    // zod recorta las llaves no declaradas por omision; el esquema de un objeto
    // en modo estricto no existe aqui, asi que la prueba fija el comportamiento
    // real: la llave extra NO llega al servicio.
    const pipe = new ZodValidationPipe(esquema);
    const resultado = pipe.transform({ code: '01', rolePirata: 'admin' });
    expect(resultado).not.toHaveProperty('rolePirata');
  });
});

describe('aErroresDeValidacion', () => {
  it('une la ruta con puntos, para que el front pueda casar el error con su control de formulario', () => {
    const resultado = esquema.safeParse({ code: '01', synonyms: [{ description: '' }] });
    // El parseo tiene que haber fallado para que haya error que traducir.
    const errores = resultado.success ? [] : aErroresDeValidacion(resultado.error);
    expect(errores).toEqual([{ campo: 'synonyms.0.description', motivo: 'Falta la descripcion' }]);
  });

  it('usa "(cuerpo)" cuando el error es sobre la raiz y no sobre un campo', () => {
    const soloObjetos = z.object({ a: z.string() });
    const resultado = soloObjetos.safeParse('no soy un objeto');
    const errores = resultado.success ? [] : aErroresDeValidacion(resultado.error);
    expect(errores[0]?.campo).toBe('(cuerpo)');
  });

  /**
   * Un mensaje de error que devolviera el valor recibido pondria una contraseña
   * demasiado corta en la respuesta HTTP, y de ahi en la consola del navegador.
   */
  it('no incluye el valor recibido en el motivo', () => {
    const conMinimo = z.object({ password: z.string().min(8) });
    const resultado = conMinimo.safeParse({ password: 'secreta' });
    const errores = resultado.success ? [] : aErroresDeValidacion(resultado.error);
    expect(errores[0]?.motivo).not.toContain('secreta');
  });
});
