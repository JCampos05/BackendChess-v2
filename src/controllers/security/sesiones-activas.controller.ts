import { Response, NextFunction } from 'express';
import { AuthRequest } from '../../types';
import * as sesionesService from '../../services/security/sesiones-activas.service';

// El token de una sesión permite actuar como su dueño: nunca se devuelve el de otra sesión.
// El de la sesión que consulta sí (ya lo tiene) porque el panel lo usa para marcar "esta sesión".
const sinTokensAjenos = <T extends { token: string | null }>(sesiones: T[], tokenActual?: string) =>
    sesiones.map(({ token, ...resto }) => ({ ...resto, ...(token === tokenActual && { token }) }));

// GET /api/sesiones/activas
export const getActivas = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const sesiones = await sesionesService.obtenerActivas();
        res.json({ ok: true, data: sinTokensAjenos(sesiones, req.token), total: sesiones.length });
    } catch (err) {
        next(err);
    }
};

// GET /api/sesiones/usuario/:idUsuario
export const getByUsuario = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idUsuario = Number(req.params.idUsuario);
        if (isNaN(idUsuario)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido', code: 'INVALID_ID' });
            return;
        }
        const sesiones = await sesionesService.obtenerPorUsuario(idUsuario);
        res.json({ ok: true, data: sinTokensAjenos(sesiones, req.token), total: sesiones.length });
    } catch (err) {
        next(err);
    }
};

// DELETE /api/sesiones/:idSesion
export const cerrarSesion = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idSesion = Number(req.params.idSesion);
        if (isNaN(idSesion)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido', code: 'INVALID_ID' });
            return;
        }
        await sesionesService.cerrarSesion(idSesion, req.token!, req.usuario!, req);
        res.json({ ok: true, mensaje: 'Sesión cerrada exitosamente' });
    } catch (err) {
        next(err);
    }
};

// POST /api/sesiones/usuario/:idUsuario/cerrar-todas
export const cerrarTodasUsuario = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idUsuario = Number(req.params.idUsuario);
        if (isNaN(idUsuario)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido', code: 'INVALID_ID' });
            return;
        }
        const { confirmar } = req.body as { confirmar?: boolean };
        const count = await sesionesService.cerrarTodasDeUsuario(
            idUsuario,
            req.token!,
            req.usuario!,
            confirmar,
            req
        );
        res.json({
            ok: true,
            mensaje: `${count} sesión(es) cerrada(s) exitosamente`,
            sesionesCerradas: count,
        });
    } catch (err) {
        next(err);
    }
};

// POST /api/sesiones/limpiar-expiradas
export const limpiarExpiradas = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const count = await sesionesService.limpiarExpiradas(req.token!, req.usuario!, req);
        res.json({
            ok: true,
            mensaje: `${count} sesión(es) expirada(s) limpiada(s)`,
            sesionesLimpiadas: count,
        });
    } catch (err) {
        next(err);
    }
};