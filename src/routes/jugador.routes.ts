import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { soloAdminGral, cualquierAdmin } from '../middleware/roles.middleware';
import { verificarAccesoJugador } from '../middleware/jugador-admin.middleware';
import * as jugadorController from '../controllers/jugador.controller';

const router = Router();

// ── Búsquedas del panel (devuelven ids numéricos) ────────────

// GET /api/jugadores/buscar?q=termino — inscripciones desde el panel
// IMPORTANTE: antes de /:id para que /buscar no se interprete como ID
router.get('/buscar', authMiddleware, soloAdminGral, jugadorController.buscar);

// GET /api/jugadores/search?nombre=&apellido1=&apellido2= — gestión de jugadores
// IMPORTANTE: antes de /:id por la misma razón que /buscar.
router.get('/search', authMiddleware, soloAdminGral, jugadorController.buscarPorCampos);

// ── Públicas — sin autenticación ─────────────────────────────

// Consulta pública de jugadores (/players-stats): sin ids numéricos, solo tokens opacos.
router.get('/consulta/buscar', jugadorController.buscarPublico);
router.get('/consulta/:token/stats', jugadorController.obtenerEstadisticasPublicas);

// ── Autenticadas ──────────────────────────────────────────────

// Carga masiva de ratings (solo adminGral). Antes de /:id para que 'ratings' no se tome como ID.
router.get('/ratings/todos', authMiddleware, soloAdminGral, jugadorController.listarParaRatings);
router.post('/ratings/masivo', authMiddleware, soloAdminGral, jugadorController.actualizarRatingsMasivo);

// GET /api/jugadores
router.get('/', authMiddleware, cualquierAdmin, jugadorController.listar);

// GET /api/jugadores/:id/stats — historial del jugador para gestión (solo administradores)
router.get('/:id/stats', authMiddleware, cualquierAdmin, verificarAccesoJugador, jugadorController.obtenerEstadisticasAdmin);

// GET /api/jugadores/:id
router.get('/:id', authMiddleware, cualquierAdmin, verificarAccesoJugador, jugadorController.obtenerUno);

// POST /api/jugadores — alta directa (permite fijar ratings). La inscripción pública no pasa por aquí.
router.post('/', authMiddleware, soloAdminGral, jugadorController.crear);

// ── Solo admins ───────────────────────────────────────────────

// PATCH /api/jugadores/:id
router.patch('/:id', authMiddleware, cualquierAdmin, verificarAccesoJugador, jugadorController.actualizar);

// PATCH /api/jugadores/:id/estado
router.patch('/:id/estado', authMiddleware, soloAdminGral, jugadorController.cambiarEstado);

// PATCH /api/jugadores/:id/confirmar-pago
router.patch('/:id/confirmar-pago', authMiddleware, soloAdminGral, jugadorController.confirmarPago);

// GET /api/jugadores/:id/elegibilidad?idTorneo=&idCategoria=
router.get('/:id/elegibilidad', authMiddleware, soloAdminGral, jugadorController.verificarElegibilidad);

export default router;