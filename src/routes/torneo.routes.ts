import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { soloAdminGral, cualquierAdmin } from '../middleware/roles.middleware';
import { verificarAccesoTorneo, verificarAccesoTorneoResuelto, resolverIdTorneoDesdeSlug } from '../middleware/torneo-admin.middleware';
import * as ctrl from '../controllers/torneo.controller';
import * as premios from '../controllers/premio.controller';
import * as logos from '../controllers/torneo-logo.controller';

const router = Router();

// ── Públicas — sin autenticación ─────────────────────────────
// El frontend público usa estas rutas para la landing
router.get('/publicos', ctrl.listarTorneosPublicos);
router.get('/anunciados', ctrl.listarTorneosAnunciados);
router.get('/activos', ctrl.listarTorneosActivos);
router.get('/proximos', ctrl.listarTorneosProximos);
router.get('/todos', ctrl.listarTodosTorneos);

// ── Autenticadas ──────────────────────────────────────────────
router.use(authMiddleware);

// Por id: solo el panel. Las vistas públicas usan /api/consulta/torneos/:slug/... (sin ids numéricos).
router.get('/:id/categorias', cualquierAdmin, ctrl.obtenerCategoriasTorneo);
router.get('/:id/clasificacion-ritmos', cualquierAdmin, ctrl.clasificacionRitmos);

router.get('/',    cualquierAdmin, ctrl.listarTorneos);
// Debe ir antes de '/:id' — si no, Express interpretaría "slug" como el valor de :id
router.get('/slug/:slug', cualquierAdmin, verificarAccesoTorneoResuelto(resolverIdTorneoDesdeSlug), ctrl.obtenerTorneoPorSlug);
// '/logos' antes de '/:id' para que no se lea como un id
router.get   ('/logos',          soloAdminGral, logos.listar);
router.post  ('/:id/logo/firma', soloAdminGral, logos.prepararSubida);
router.put   ('/:id/logo',       soloAdminGral, logos.guardar);
router.put   ('/:id/logo/enlace', soloAdminGral, logos.guardarEnlace);
router.delete('/:id/logo',       soloAdminGral, logos.quitar);

router.get('/:id', cualquierAdmin, verificarAccesoTorneo(), ctrl.obtenerTorneo);

// ── CRUD exclusivo adminGral ──────────────────────────────────
router.post  ('/',    soloAdminGral, ctrl.crearTorneo);
router.post  ('/anunciar', soloAdminGral, ctrl.anunciarTorneo);
router.put   ('/:id', soloAdminGral, ctrl.actualizarTorneo);
router.delete('/:id', soloAdminGral, ctrl.eliminarTorneo);

// ── Estado ────────────────────────────────────────────────────
router.patch('/:id/estado',    soloAdminGral, ctrl.cambiarEstado);
router.patch('/:id/activo',    soloAdminGral, ctrl.toggleActivo);
router.patch('/:id/es-actual', soloAdminGral, ctrl.toggleEsActual);

// ── Categorías (adminGral o adminTorneo asignado) ─────────────
router.post  ('/:id/categorias',               verificarAccesoTorneo(), ctrl.asignarCategoria);
router.put   ('/:id/categorias/:idCategoria',  verificarAccesoTorneo(), ctrl.actualizarCategoria);
router.delete('/:id/categorias/:idCategoria',  verificarAccesoTorneo(), ctrl.desasignarCategoria);

// ── Ratings desde las listas (adminGral o adminTorneo asignado) ──
router.post  ('/:id/ratings',                  cualquierAdmin, verificarAccesoTorneo(), ctrl.actualizarRatings);

// ── Premios: ambos roles consultan y registran la entrega; autorizar, cambiar ganador y revertir es de adminGral ──
router.get   ('/:id/premios',                                      cualquierAdmin, verificarAccesoTorneo(), premios.reporte);
router.post  ('/:id/premios/autorizar',                            soloAdminGral, premios.autorizar);
router.put   ('/:id/premios/:idTorneoCategoria/:lugar/ganador',    soloAdminGral, premios.cambiarGanador);
router.delete('/:id/premios/:idTorneoCategoria/:lugar/ganador',    soloAdminGral, premios.restaurarGanador);
router.post  ('/:id/premios/:idTorneoCategoria/:lugar/entregar',   cualquierAdmin, verificarAccesoTorneo(), premios.entregar);
router.post  ('/:id/premios/:idTorneoCategoria/:lugar/revertir',   soloAdminGral, premios.revertir);

// ── Patrocinadores ────────────────────────────────────────────
router.get   ('/:id/patrocinadores',                 soloAdminGral, ctrl.listarPatrocinadores);
router.post  ('/:id/patrocinadores',                 soloAdminGral, ctrl.asignarPatrocinador);
router.delete('/:id/patrocinadores/:idPatrocinador', soloAdminGral, ctrl.removerPatrocinador);

// ── Admins asignados ──────────────────────────────────────────
router.post  ('/:id/admins',            soloAdminGral, ctrl.asignarAdmin);
router.delete('/:id/admins/:idUsuario', soloAdminGral, ctrl.removerAdmin);

export default router;