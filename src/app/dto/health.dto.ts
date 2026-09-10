import { z } from 'zod';

/**
 * Respuesta de `GET /api/`. Es el endpoint que usa el healthcheck del contenedor
 * y el smoke de CI: si cambia su forma, el `Dockerfile` y el job de CI dejan de
 * reconocer una API sana y el despliegue se marca como fallido estando bien.
 */
export const saludSchema = z.object({
  msg: z.string(),
  service: z.string(),
  /** Si la base responde. Es lo que distingue "la API vive" de "la API sirve". */
  database: z.enum(['up', 'down']),
});
export type SaludDto = z.infer<typeof saludSchema>;
