import prisma from '../config/database';
import { NotFoundError, ValidationError } from '../middleware/error.middleware';
import { tokenDeJugador, idDeToken } from '../utils/token-publico';
import { inscripcionesCerradas } from '../utils/fecha.utils';
import { inscribirEnTorneo, inscribirEnLiga, buscarJugadorSimilar, InscribirEnTorneoDto, InscribirEnLigaDto } from './inscripcion-admin.service';

// ── Categorías de un torneo, con cupo/cierre visibles para el público ──
// Ni el endpoint público de torneos ni el de admin exponían cupo_maximo
// a nivel categoría — es lo que permite a la UI mostrar "quedan N lugares"
// o deshabilitar una categoría llena/cerrada antes de intentar inscribirse.

export const listarCategoriasPublicas = async (idTorneo: number) => {
    const torneo = await prisma.torneo.findUnique({
        where: { idTorneo },
        select: { idTorneo: true, cierre_inscripciones: true, cupo_maximo: true },
    });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');

    // Cupo del TORNEO completo (todas las categorías juntas) — antes solo se
    // consideraba el cupo por categoría, así que un torneo con cupo_maximo a
    // nivel torneo (sin límite por categoría) nunca mostraba "lleno" en el
    // formulario público, aunque el backend sí lo rechazara al inscribir.
    const inscritosTorneo = torneo.cupo_maximo
        ? await prisma.inscripcion.count({
            where: { idTorneo, estado: { not: 'cancelado' } },
        })
        : 0;
    const torneoLleno = torneo.cupo_maximo ? inscritosTorneo >= torneo.cupo_maximo : false;

    const categorias = await prisma.torneoCategoria.findMany({
        where: { idTorneo, activo: true },
        select: {
            idCategoria: true,
            rondas: true,
            cierre_inscripciones: true,
            cupo_maximo: true,
            categoria: {
                select: { idCategoria: true, nombre: true, costo: true, edadMinima: true, edadMaxima: true, anioNacimientoDesde: true, anioNacimientoHasta: true, tipo_validacion_edad: true },
            },
        },
        orderBy: { idCategoria: 'asc' },
    });

    return Promise.all(categorias.map(async (tc) => {
        const cierreEfectivo = tc.cierre_inscripciones ?? torneo.cierre_inscripciones;
        const inscritos = tc.cupo_maximo
            ? await prisma.inscripcion.count({
                where: { idTorneo, idCategoria: tc.idCategoria, estado: { not: 'cancelado' } },
            })
            : 0;
        const categoriaLlena = tc.cupo_maximo ? inscritos >= tc.cupo_maximo : false;

        return {
            idCategoria:         tc.categoria.idCategoria,
            nombre:              tc.categoria.nombre,
            costo:               tc.categoria.costo,
            edadMinima:          tc.categoria.edadMinima,
            edadMaxima:          tc.categoria.edadMaxima,
            anioNacimientoDesde: tc.categoria.anioNacimientoDesde,
            anioNacimientoHasta: tc.categoria.anioNacimientoHasta,
            tipoValidacionEdad:  tc.categoria.tipo_validacion_edad,
            rondas:              tc.rondas,
            cierreInscripciones: cierreEfectivo,
            cupoMaximo:          tc.cupo_maximo,
            inscritos,
            cupoDisponible:      tc.cupo_maximo ? Math.max(tc.cupo_maximo - inscritos, 0) : null,
            cerrada:             await inscripcionesCerradas(cierreEfectivo),
            llena:               categoriaLlena || torneoLleno,
        };
    }));
};

// ── Búsqueda de jugador, sanitizada para uso público ──────────
// Reusa buscarJugadorSimilar (misma comparación por nombre/apellido que usa el
// registro manual de admin) pero solo devuelve lo necesario para que la persona
// se reconozca: nombre, un token opaco y su última participación. Nunca expone
// teléfono, fecha de nacimiento, ratings, estado, pagos ni ids numéricos.

type UltimaParticipacion = { tipo: 'torneo' | 'liga'; evento: string; detalle: string; fecha: Date | null } | null;

type JugadorConHistorial = Awaited<ReturnType<typeof buscarJugadorSimilar>>[number];

const aCandidatoPublico = (j: JugadorConHistorial) => {
    const t = j.inscripciones[0];
    const l = j.jugadores_liga[0];
    let ultima: UltimaParticipacion = null;
    if (l && (!t || (l.fecha_inscripcion?.getTime() ?? 0) > (t.fecha_inscripcion?.getTime() ?? 0))) {
        ultima = { tipo: 'liga', evento: l.liga.nombre ?? '', detalle: l.grupo.nombre, fecha: l.liga.fecha_inicio };
    } else if (t) {
        ultima = { tipo: 'torneo', evento: t.torneo.nombre ?? '', detalle: t.categoria?.nombre ?? '', fecha: t.torneo.fecha };
    }
    return {
        token: tokenDeJugador(j.idJugador),
        nombre: j.nombre,
        apellido1: j.apellido1,
        apellido2: j.apellido2,
        ultima,
    };
};

export const buscarJugadorPublico = async (q: string) => {
    const resultados = await buscarJugadorSimilar(q);
    return resultados.map(aCandidatoPublico);
};

const sinAcentos = (t?: string | null): string =>
    (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/**
 * Jugador ya registrado con el mismo nombre completo (sin importar mayúsculas ni acentos) cuando la persona
 * NO eligió su perfil ("Ninguno de estos"). Si además la fecha de nacimiento coincide, es la misma persona:
 * se devuelve como candidato para que la UI le pida verificar o elegir su perfil. Si la fecha difiere, es un
 * homónimo (o un dato mal escrito) y no se puede resolver desde el formulario público: se pide contactar a un admin.
 * Así el formulario público nunca sobrescribe los datos de un jugador existente.
 */
export const detectarJugadorExistente = async (datos: {
    tokenJugador?: string; nombre?: string; apellido1?: string; apellido2?: string; fecha_nacimiento?: string;
}) => {
    if (datos.tokenJugador || !datos.nombre || !datos.apellido1) return null;
    const nombre = sinAcentos(datos.nombre);
    const ap1 = sinAcentos(datos.apellido1);
    const ap2 = sinAcentos(datos.apellido2);

    const posibles = await buscarJugadorSimilar(`${datos.nombre.trim()} ${datos.apellido1.trim()}`);
    const iguales = posibles.filter(j =>
        sinAcentos(j.nombre) === nombre && sinAcentos(j.apellido1) === ap1 && sinAcentos(j.apellido2) === ap2);
    if (iguales.length === 0) return null;

    const dia = (f?: Date | string | null) => (f ? new Date(f).toISOString().slice(0, 10) : '');
    const mismaPersona = iguales.filter(j => datos.fecha_nacimiento && dia(j.fecha_nacimiento) === datos.fecha_nacimiento);
    return mismaPersona.length > 0
        ? { tipo: 'misma_persona' as const, candidatos: mismaPersona.map(aCandidatoPublico) }
        : { tipo: 'homonimo' as const, candidatos: [] };
};

/** Convierte el token opaco que manda el formulario público en el id interno; token inválido = error 400. */
const idDesdeToken = (token?: string): number | undefined => {
    if (!token) return undefined;
    const id = idDeToken(token);
    if (!id) throw new ValidationError('La selección del jugador no es válida, vuelve a intentarlo');
    return id;
};

/** Datos comunes (torneo y liga) de la respuesta pública de una inscripción recién creada. */
const datosPublicosComprobante = (i: {
    folio: string | null;
    codigo_verificacion: string | null;
    fecha_inscripcion: Date | null;
    jugador: { nombre: string; apellido1: string; apellido2?: string | null };
}) => ({
    folio: i.folio,
    codigo_verificacion: i.codigo_verificacion,
    fecha_inscripcion: i.fecha_inscripcion,
    jugador: { nombre: i.jugador.nombre, apellido1: i.jugador.apellido1, apellido2: i.jugador.apellido2 ?? null },
});

// ── Crear inscripción pública ─────────────────────────────────
// Reusa inscribirEnTorneo (cierre por categoría/torneo, cupo, duplicado
// exacto y por nombre, validación de edad) forzando que el pago NUNCA
// llegue confirmado desde un endpoint sin autenticación.

export type InscribirPublicoDto = Omit<InscribirEnTorneoDto, 'pago_confirmado' | 'monto_pagado' | 'rating_inicial'>;

export const inscribirPublico = async (datos: InscribirPublicoDto & { tokenJugador?: string }) => {
    const { tokenJugador, ...resto } = datos;
    const idJugador = idDesdeToken(tokenJugador);
    // Con un registro existente elegido, el formulario público NO modifica sus datos guardados
    // (teléfono, fecha de nacimiento): cualquier corrección la hace un administrador.
    if (idJugador) { delete resto.telefono; delete resto.fecha_nacimiento; }
    const i = await inscribirEnTorneo({
        ...resto,
        idJugador,
        pago_confirmado: false,
        monto_pagado: 0,
    });
    // Sin sesión solo se devuelve lo que necesita el comprobante: ningún id numérico.
    return {
        ...datosPublicosComprobante(i),
        torneo: { nombre: i.torneo.nombre, fecha: i.torneo.fecha, lugar: i.torneo.lugar, hora_inicio: i.torneo.hora_inicio },
        categoria: i.categoria ? { nombre: i.categoria.nombre } : null,
    };
};

// ── Ligas públicas ────────────────────────────────────────────

/** Liga activa por slug, con cupo/cierre de la liga y de cada grupo para decidir en la UI antes de inscribirse. */
export const obtenerLigaPublicaPorSlug = async (slug: string) => {
    const liga = await prisma.infoLiga.findUnique({
        where: { slug },
        select: {
            idLiga: true, nombre: true, slug: true, descripcion: true,
            lugar: true, direccion: true, url_maps: true,
            fecha_inicio: true, fecha_fin: true, tipo_sistema: true,
            costo_inscripcion: true, cierre_inscripciones: true, max_jugadores: true,
            notas: true, activo: true,
            sistema_pago: { select: { nombreCuenta: true, banco: true, numeroCuenta: true, clabe: true, telefono: true } },
            ritmo_juego: { select: { nombre: true, minutos: true, incremento: true } },
            grupos: {
                where: { activo: true },
                orderBy: { nombre: 'asc' },
                select: { idGrupoLiga: true, nombre: true, descripcion: true, rondas: true, max_jugadores: true },
            },
        },
    });
    if (!liga || !liga.activo) throw new NotFoundError('Liga no encontrada');

    const inscritosPorGrupo = await prisma.jugadorLiga.groupBy({
        by: ['idGrupoLiga'],
        where: { idLiga: liga.idLiga, estado: { not: 'cancelado' } },
        _count: { _all: true },
    });
    const conteo = new Map(inscritosPorGrupo.map(g => [g.idGrupoLiga, g._count._all]));
    const inscritosLiga = [...conteo.values()].reduce((a, b) => a + b, 0);
    const ligaLlena = liga.max_jugadores ? inscritosLiga >= liga.max_jugadores : false;

    const { activo, ...datosLiga } = liga;
    return {
        ...datosLiga,
        inscritos: inscritosLiga,
        cupoDisponible: liga.max_jugadores ? Math.max(liga.max_jugadores - inscritosLiga, 0) : null,
        cerrada: await inscripcionesCerradas(liga.cierre_inscripciones),
        llena: ligaLlena,
        grupos: liga.grupos.map(g => {
            const inscritos = conteo.get(g.idGrupoLiga) ?? 0;
            return {
                ...g,
                inscritos,
                cupoDisponible: g.max_jugadores ? Math.max(g.max_jugadores - inscritos, 0) : null,
                llena: ligaLlena || (g.max_jugadores ? inscritos >= g.max_jugadores : false),
            };
        }),
    };
};

/** Inscripción pública a liga: reusa inscribirEnLiga (cierre, cupos, duplicado) y fuerza pago sin confirmar. */
export type InscribirPublicoLigaPayload = Omit<InscribirEnLigaDto, 'pago_confirmado' | 'monto_pagado' | 'rating_inicial' | 'numero_jugador' | 'posicion'>;

export const inscribirPublicoLiga = async (datos: InscribirPublicoLigaPayload & { tokenJugador?: string }) => {
    const { tokenJugador, ...resto } = datos;
    const idJugador = idDesdeToken(tokenJugador);
    // Con un registro existente elegido, el formulario público NO modifica sus datos guardados
    // (teléfono, fecha de nacimiento): cualquier corrección la hace un administrador.
    if (idJugador) { delete resto.telefono; delete resto.fecha_nacimiento; }
    const i = await inscribirEnLiga({
        ...resto,
        idJugador,
        pago_confirmado: false,
        monto_pagado: 0,
    });
    return {
        ...datosPublicosComprobante(i),
        liga: { nombre: i.liga.nombre, fecha_inicio: i.liga.fecha_inicio, lugar: i.liga.lugar },
        grupo: { nombre: i.grupo.nombre },
    };
};
