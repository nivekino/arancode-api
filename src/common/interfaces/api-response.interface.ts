/**
 * Forma unica del envoltorio estandar de la API: `{ statusCode, message,
 * resource?, isError }`.
 *
 * La forma es UNA y la produce la infraestructura: el `ResponseInterceptor` en
 * el camino de exito y el `HttpExceptionFilter` en el de error. Ningun
 * controlador arma el cuerpo a mano.
 *
 * Es lo que permite que el front tenga un solo tipo de respuesta en vez de tener
 * que conocer la forma de cada endpoint por separado.
 */
export interface ApiResponse<T = unknown> {
  statusCode: number;
  message: string;
  resource?: T;
  isError: boolean;
}
