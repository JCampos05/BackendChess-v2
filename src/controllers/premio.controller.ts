import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import * as premioService from '../services/premio.service';
import {
    torneoParamSchema,
    premioParamsSchema,
    cambiarGanadorSchema,
    autorizarSchema,
} from '../validations/premio.validations';

/** Ejecuta la acción y responde con el reporte actualizado; los errores van al middleware común. */
const responder = (accion: (req: AuthRequest) => Promise<unknown>) =>
    async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
        try {
            res.json({ ok: true, data: await accion(req) });
        } catch (err) {
            next(err);
        }
    };

const referencia = (req: AuthRequest) => {
    const { id, idTorneoCategoria, lugar } = premioParamsSchema.parse(req.params);
    return { idTorneo: id, ref: { idTorneoCategoria, lugar } };
};

// GET /api/torneos/:id/premios
export const reporte = responder((req) => premioService.obtenerReporte(torneoParamSchema.parse(req.params).id));

// POST /api/torneos/:id/premios/autorizar
export const autorizar = responder((req) => {
    const { id } = torneoParamSchema.parse(req.params);
    const { premios } = autorizarSchema.parse(req.body);
    return premioService.autorizar(id, req.usuario!.idUsuario, premios);
});

// PUT /api/torneos/:id/premios/:idTorneoCategoria/:lugar/ganador
export const cambiarGanador = responder((req) => {
    const { idTorneo, ref } = referencia(req);
    const { idJugador, nota } = cambiarGanadorSchema.parse(req.body);
    return premioService.cambiarGanador(idTorneo, ref, idJugador, nota);
});

// DELETE /api/torneos/:id/premios/:idTorneoCategoria/:lugar/ganador
export const restaurarGanador = responder((req) => {
    const { idTorneo, ref } = referencia(req);
    return premioService.restaurarGanador(idTorneo, ref);
});

// POST /api/torneos/:id/premios/:idTorneoCategoria/:lugar/entregar
export const entregar = responder((req) => {
    const { idTorneo, ref } = referencia(req);
    return premioService.marcarEntregado(idTorneo, ref, req.usuario!.idUsuario);
});

// POST /api/torneos/:id/premios/:idTorneoCategoria/:lugar/revertir
export const revertir = responder((req) => {
    const { idTorneo, ref } = referencia(req);
    return premioService.revertir(idTorneo, ref);
});
