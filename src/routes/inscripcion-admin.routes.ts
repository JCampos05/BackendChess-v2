import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { soloAdminGral } from '../middleware/roles.middleware';
import { verificarAccesoTorneoResuelto, resolverIdTorneoDesdeFolio } from '../middleware/torneo-admin.middleware';
import * as ctrl from '../controllers/inscripcion-admin.controller';

const router = Router();

router.use(authMiddleware);

// Inscribir desde el panel permite marcar el pago como confirmado en cualquier torneo o liga, y la búsqueda
// devuelve teléfono y fecha de nacimiento: es exclusivo de adminGral (igual que la pantalla).
router.post('/',                           soloAdminGral, ctrl.crear);
router.get('/buscar-jugador',              soloAdminGral, ctrl.buscarJugador);
router.get('/eventos-activos',             soloAdminGral, ctrl.getEventosActivos);
router.get('/torneo/:idTorneo/categorias', soloAdminGral, ctrl.getCategoriasByTorneo);
router.get('/liga/:idLiga/grupos',         soloAdminGral, ctrl.getGruposByLiga);
// Un adminTorneo solo puede reemitir comprobantes de inscripciones de SUS torneos
router.get('/folio/:folio/comprobante',    verificarAccesoTorneoResuelto(resolverIdTorneoDesdeFolio), ctrl.getComprobante);

export default router;