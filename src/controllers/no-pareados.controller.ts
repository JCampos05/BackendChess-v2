import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import { noPareadosDeRonda } from '../services/no-pareados.service';
import { ValidationError } from '../middleware/error.middleware';

const entero = (v: unknown, nombre: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new ValidationError(`${nombre} inválido`);
    return n;
};

// GET /api/inscripciones/torneo/:idTorneo/categoria/:idTorneoCategoria/ronda/:numero/no-pareados
export const listar = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        const data = await noPareadosDeRonda(
            entero(req.params.idTorneo, 'Torneo'),
            entero(req.params.idTorneoCategoria, 'Categoría'),
            entero(req.params.numero, 'Ronda')
        );
        res.json({ ok: true, data });
    } catch (e) { next(e); }
};
