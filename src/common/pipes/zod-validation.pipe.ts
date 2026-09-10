import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, ZodType } from 'zod';

/**
 * Detalle de un campo que no paso la validacion. Es lo que el front recibe en
 * `resource.errors` y lo que pinta junto a cada campo del formulario.
 *
 * Solo lleva la RUTA del campo y el motivo. Nunca el valor recibido: un
 * `password` demasiado corto no debe volver en la respuesta de error, y de ahi
 * al log del navegador.
 */
export interface ErrorDeValidacion {
  campo: string;
  motivo: string;
}

/**
 * Pipe de validacion con zod.
 *
 * Es propio y no `nestjs-zod` por una razon verificable: ese paquete declara
 * `peerDependencies: { "@nestjs/common": "^10 || ^11" }` y este repo corre
 * NestJS 12. Con `engine-strict` y la resolucion de peers de pnpm, instalarlo es
 * un conflicto declarado; forzarlo seria depender de que su integracion siga
 * funcionando por accidente. Lo que ese paquete aporta y aqui se necesita son
 * treinta lineas.
 *
 * Es un pipe y no una llamada dentro de cada metodo del controlador a proposito:
 * una validacion que hay que acordarse de invocar es una validacion que algun dia
 * se olvida, y el metodo sigue corriendo con datos sin validar.
 *
 * Se usa por endpoint (`@UsePipes(new ZodValidationPipe(esquema))`) y no como
 * pipe global, porque el esquema depende del DTO de cada ruta.
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const resultado = this.schema.safeParse(value);

    if (!resultado.success) {
      throw new BadRequestException({
        // El array en `message` es lo que el HttpExceptionFilter reconoce como
        // detalle de validacion y coloca en `resource.errors` con un `message`
        // generico. No se arma aqui el cuerpo de la respuesta: eso produciria
        // doble envoltura.
        message: aErroresDeValidacion(resultado.error),
      });
    }

    return resultado.data;
  }
}

/**
 * Traduce un `ZodError` a la lista que viaja al front.
 *
 * `issue.path` puede venir vacia (error sobre la raiz del objeto) o traer
 * indices numericos de arreglos (`synonyms.0.description`): se une con puntos
 * para que el front pueda casar el campo con su control de formulario.
 */
export function aErroresDeValidacion(error: ZodError): ErrorDeValidacion[] {
  return error.issues.map((issue) => ({
    campo: issue.path.length > 0 ? issue.path.join('.') : '(cuerpo)',
    motivo: issue.message,
  }));
}
