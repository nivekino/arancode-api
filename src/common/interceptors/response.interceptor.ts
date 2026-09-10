import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ApiResponse } from '../interfaces/api-response.interface';

/**
 * Envuelve las respuestas exitosas en `{ statusCode, message: 'OK', resource,
 * isError: false }`.
 *
 * Es global (se registra con APP_INTERCEPTOR en AppModule): un controlador que
 * devuelva su propio envoltorio termina con DOBLE envoltura
 * (`resource: { status, data }`), y el front lo ve como un campo anidado de mas.
 * Los controladores devuelven su DTO desnudo.
 */
@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, ApiResponse<T>> {
  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<ApiResponse<T>> {
    const response = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((resource) => ({
        statusCode: response.statusCode,
        message: 'OK',
        resource,
        isError: false,
      })),
    );
  }
}
