import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import {
    crearJugadorSchema,
    actualizarJugadorSchema,
    filtrosJugadorSchema,
    ratingsMasivoSchema,
} from '../validations/jugador.validations';
import * as jugadorService from '../services/jugador.service';
import { idDeToken } from '../utils/token-publico';
import { jugadoresDeSusTorneos } from '../middleware/jugador-admin.middleware';

// GET /api/jugadores
export const listar = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const filtros   = filtrosJugadorSchema.parse(req.query);
        // El admin de torneo solo lista jugadores inscritos en sus torneos
        const alcance = req.usuario!.rol === 'adminTorneo' ? jugadoresDeSusTorneos(req.usuario!.idUsuario) : undefined;
        const resultado = await jugadorService.listarJugadores(filtros, alcance);
        res.json({ ok: true, ...resultado });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/buscar?q=termino
export const buscar = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const termino = (req.query.q as string) ?? '';
        if (termino.length < 2) {
            res.status(400).json({ ok: false, mensaje: 'Mínimo 2 caracteres' });
            return;
        }
        const jugadores = await jugadorService.buscarJugadoresPorNombre(termino);
        res.json({ ok: true, data: jugadores });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/search?nombre=&apellido1=&apellido2=
export const buscarPorCampos = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { nombre, apellido1, apellido2 } = req.query as Record<string, string | undefined>;
        if (!nombre?.trim() && !apellido1?.trim()) {
            res.status(400).json({ ok: false, mensaje: 'Se requiere al menos nombre o apellido1' });
            return;
        }
        const jugadores = await jugadorService.buscarJugadoresPorCampos({ nombre, apellido1, apellido2 });
        res.json({ ok: true, data: jugadores });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/consulta/buscar?q= — público, usado por /players-stats (sin ids numéricos)
export const buscarPublico = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const termino = (req.query.q as string) ?? '';
        if (termino.trim().length < 2) {
            res.status(400).json({ ok: false, mensaje: 'Mínimo 2 caracteres' });
            return;
        }
        const jugadores = await jugadorService.buscarJugadoresPublico(termino);
        res.json({ ok: true, data: jugadores });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/consulta/:token/stats — público, usado por /players-stats
export const obtenerEstadisticasPublicas = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = idDeToken(String(req.params.token));
        if (!idJugador) {
            res.status(404).json({ ok: false, mensaje: 'Jugador no encontrado' });
            return;
        }
        const data = await jugadorService.obtenerEstadisticasPublicas(idJugador);
        res.json({ ok: true, data });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/:id/stats — administradores (gestión de jugadores), con id numérico
export const obtenerEstadisticasAdmin = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = Number(req.params.id);
        if (isNaN(idJugador)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido' });
            return;
        }
        const data = await jugadorService.obtenerEstadisticasPublicas(idJugador);
        res.json({ ok: true, data });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/:id
export const obtenerUno = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = Number(req.params.id);
        if (isNaN(idJugador)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido' });
            return;
        }
        const jugador = await jugadorService.obtenerJugadorPorId(idJugador);
        res.json({ ok: true, data: jugador });
    } catch (err) {
        next(err);
    }
};

// POST /api/jugadores
export const crear = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const datos   = crearJugadorSchema.parse(req.body);
        const jugador = await jugadorService.crearJugador(datos);
        res.status(201).json({ ok: true, mensaje: 'Jugador registrado', data: jugador });
    } catch (err) {
        next(err);
    }
};

// PATCH /api/jugadores/:id
export const actualizar = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = Number(req.params.id);
        if (isNaN(idJugador)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido' });
            return;
        }
        const datos   = actualizarJugadorSchema.parse(req.body);
        const jugador = await jugadorService.actualizarJugador(idJugador, datos);
        res.json({ ok: true, mensaje: 'Jugador actualizado', data: jugador });
    } catch (err) {
        next(err);
    }
};

// PATCH /api/jugadores/:id/estado
export const cambiarEstado = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = Number(req.params.id);
        if (isNaN(idJugador)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido' });
            return;
        }

        const { estado } = req.body as { estado: string };
        const estadosValidos = ['pendiente_pago', 'activo', 'inactivo'] as const;
        type EstadoValido = typeof estadosValidos[number];

        if (!estadosValidos.includes(estado as EstadoValido)) {
            res.status(400).json({
                ok: false,
                mensaje: `Estado inválido. Opciones: ${estadosValidos.join(', ')}`,
            });
            return;
        }

        const jugador = await jugadorService.cambiarEstadoJugador(
            idJugador,
            estado as EstadoValido
        );
        res.json({ ok: true, mensaje: `Estado cambiado a ${estado}`, data: jugador });
    } catch (err) {
        next(err);
    }
};

// PATCH /api/jugadores/:id/confirmar-pago
// Un adminGral o adminTorneo confirma el pago → jugador pasa a activo
export const confirmarPago = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador = Number(req.params.id);
        if (isNaN(idJugador)) {
            res.status(400).json({ ok: false, mensaje: 'ID inválido' });
            return;
        }
        const jugador = await jugadorService.confirmarPagoJugador(idJugador);
        res.json({ ok: true, mensaje: 'Pago confirmado. Jugador activado.', data: jugador });
    } catch (err) {
        next(err);
    }
};

// GET /api/jugadores/:id/elegibilidad?idTorneo=1&idCategoria=2
// Verifica si un jugador puede inscribirse en un torneo/categoría
export const verificarElegibilidad = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const idJugador  = Number(req.params.id);
        const idTorneo   = Number(req.query.idTorneo);
        const idCategoria = req.query.idCategoria ? Number(req.query.idCategoria) : undefined;

        if (isNaN(idJugador) || isNaN(idTorneo)) {
            res.status(400).json({
                ok: false,
                mensaje: 'Se requieren idJugador e idTorneo válidos',
            });
            return;
        }

        const resultado = await jugadorService.verificarElegibilidad(
            idJugador,
            idTorneo,
            idCategoria
        );
        res.json({ ok: true, data: resultado });
    } catch (err) {
        next(err);
    }
};
// GET /api/jugadores/ratings/todos — todos los jugadores con sus ratings (solo adminGral)
export const listarParaRatings = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const data = await jugadorService.listarJugadoresParaRatings();
        res.json({ ok: true, data });
    } catch (err) {
        next(err);
    }
};

// POST /api/jugadores/ratings/masivo — aplica un mismo campo de rating a muchos jugadores (solo adminGral)
export const actualizarRatingsMasivo = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const datos = ratingsMasivoSchema.parse(req.body);
        const resultado = await jugadorService.actualizarRatingsMasivo(datos);
        res.json({ ok: true, data: resultado });
    } catch (err) {
        next(err);
    }
};
