import { Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { AuthRequest } from '../types';

/** Jugadores que gestiona un adminTorneo: los inscritos en alguno de los torneos que tiene asignados. */
export const jugadoresDeSusTorneos = (idUsuario: number): Prisma.JugadorWhereInput => ({
    inscripciones: { some: { torneo: { admins_asignados: { some: { idUsuario, activo: true } } } } },
});

/** Rutas /jugadores/:id — adminGral pasa siempre; adminTorneo solo con jugadores de sus torneos. */
export const verificarAccesoJugador = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.usuario) {
        res.status(401).json({ ok: false, mensaje: 'No autenticado', code: 'UNAUTHORIZED' });
        return;
    }
    if (req.usuario.rol === 'adminGral') {
        next();
        return;
    }

    const idJugador = Number(req.params.id);
    if (!Number.isInteger(idJugador) || idJugador <= 0) {
        res.status(400).json({ ok: false, mensaje: 'ID inválido', code: 'INVALID_ID' });
        return;
    }

    try {
        const propio = await prisma.jugador.findFirst({
            where: { idJugador, ...jugadoresDeSusTorneos(req.usuario.idUsuario) },
            select: { idJugador: true },
        });
        if (!propio) {
            res.status(403).json({ ok: false, mensaje: 'Este jugador no está inscrito en tus torneos', code: 'JUGADOR_FORBIDDEN' });
            return;
        }
        next();
    } catch (err) {
        next(err);
    }
};
