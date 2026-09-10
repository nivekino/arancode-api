/**
 * Forma unica del envoltorio estandar de la API: `{ statusCode, message,
 * resource?, isError }`.
 *
 * El origen CodeIgniter no tenia una forma unica: cada controlador armaba su
 * propio cuerpo con `$this->respond([...])`, y por eso `login` devolvia
 * `{ status, message, token }`, `list` devolvia `{ status, data, totalCount }` y
 * `fail()` devolvia el formato de ResponseTrait. El front tenia que saber la
 * forma de cada endpoint. Aqui la produce el `ResponseInterceptor` en el camino
 * de exito y el `HttpExceptionFilter` en el de error, y ningun controlador la
 * arma a mano.
 */
export interface ApiResponse<T = unknown> {
  statusCode: number;
  message: string;
  resource?: T;
  isError: boolean;
}
