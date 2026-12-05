import { z } from 'zod';

const entero = z.coerce.number().int().positive();

export const torneoParamSchema = z.object({ id: entero });

export const premioParamsSchema = z.object({
    id: entero,
    idTorneoCategoria: entero,
    lugar: entero,
});

export const cambiarGanadorSchema = z.object({
    idJugador: entero,
    nota: z.string().trim().min(3, 'Escribe el motivo del cambio').max(500),
});

export const autorizarSchema = z.object({
    premios: z
        .array(z.object({ idTorneoCategoria: entero, lugar: entero, idJugador: entero }))
        .min(1, 'No hay premios por autorizar')
        .max(500),
});
