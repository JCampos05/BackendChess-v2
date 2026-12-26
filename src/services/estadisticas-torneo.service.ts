import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { NotFoundError } from '../middleware/error.middleware';
import { obtenerTipoRatingTorneo, ratingSegunTipo } from '../utils/rating.utils';
import { claseDeTorneoCategoria } from './ritmo-rating-config.service';
import { bonificacionesDeRonda } from './bye-puntos.service';

// ── Includes reutilizables ───────────────────────────────────

const INCLUDE_JUGADOR = {
    jugador: {
        select: {
            idJugador: true,
            nombre: true,
            apellido1: true,
            apellido2: true,
            rating_estatal: true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
            fecha_nacimiento: true,
        },
    },
} satisfies Prisma.EstadisticaTorneoInclude;

const INCLUDE_COMPLETO = {
    jugador: {
        select: {
            idJugador: true,
            nombre: true,
            apellido1: true,
            apellido2: true,
            rating_estatal: true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
            fecha_nacimiento: true,
        },
    },
    torneo: { select: { idTorneo: true, nombre: true, fecha: true, lugar: true } },
    torneo_categoria: {
        select: {
            idTorneoCat: true,
            rondas: true,
            categoria: { select: { idCategoria: true, nombre: true } },
        },
    },
} satisfies Prisma.EstadisticaTorneoInclude;

// ── Parseo seguro de desempates ──────────────────────────────

const parsearDesempates = (raw: unknown): Record<string, unknown> => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw as Record<string, unknown>;
    if (typeof raw === 'string') {
        try { return JSON.parse(raw); } catch { return {}; }
    }
    return {};
};

// ── Consultas ────────────────────────────────────────────────

export const getAllEstadisticas = async () => {
    return prisma.estadisticaTorneo.findMany({
        include: INCLUDE_COMPLETO,
        orderBy: [{ puntos: 'desc' }, { posicion_actual: 'asc' }],
    });
};

export const getEstadisticasByTorneo = async (idTorneo: number) => {
    return prisma.estadisticaTorneo.findMany({
        where: { idTorneo },
        include: {
            jugador: INCLUDE_JUGADOR.jugador,
            torneo_categoria: {
                select: {
                    idTorneoCat: true,
                    categoria: { select: { idCategoria: true, nombre: true } },
                },
            },
        },
        orderBy: [{ puntos: 'desc' }, { victorias: 'desc' }],
    });
};

export const getEstadisticasByTorneoCategoria = async (
    idTorneo: number,
    idTorneoCategoria: number
) => {
    return prisma.estadisticaTorneo.findMany({
        where: { idTorneo, idTorneoCategoria },
        include: INCLUDE_JUGADOR,
        orderBy: { posicion_actual: 'asc' },
    });
};

/**
 * Calcula estadísticas desde la BD hasta una ronda específica.
 * Reemplaza el query SQL crudo original usando relaciones Prisma.
 *
 * Estrategia: obtener todas las partidas de mesas cuya ronda sea
 * <= numeroRonda para el torneo+categoria, luego calcular en memoria.
 * Es equivalente al query original pero sin SQL crudo.
 */
export const getEstadisticasHastaRonda = async (
    idTorneo: number,
    idTorneoCategoria: number,
    numeroRonda: number
) => {
    const tipoRating = await obtenerTipoRatingTorneo(idTorneo);
    const claseRitmo = tipoRating === 'nacional' ? await claseDeTorneoCategoria(idTorneoCategoria) : null;

    // 1. Buscar la categoría para obtener idCategoria
    const torneoCategoria = await prisma.torneoCategoria.findUnique({
        where: { idTorneoCat: idTorneoCategoria },
        select: { idCategoria: true },
    });
    if (!torneoCategoria) throw new NotFoundError('Categoría de torneo no encontrada');

    // 2. Inscripciones confirmadas en esa categoría+torneo
    const inscripciones = await prisma.inscripcion.findMany({
        where: {
            idTorneo,
            idCategoria: torneoCategoria.idCategoria,
            estado: 'confirmado',
        },
        select: {
            rondas_estado: true,
            excluido: true,
            jugador: {
                select: {
                    idJugador: true,
                    nombre: true,
                    apellido1: true,
                    apellido2: true,
                    rating_estatal: true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
                    fecha_nacimiento: true,
                },
            },
        },
    });

    if (inscripciones.length === 0) return [];

    // 3. Partidas jugadas en las rondas <= numeroRonda del torneo+categoria
    const partidas = await prisma.partida.findMany({
        where: {
            mesa: {
                ronda: {
                    idTorneo,
                    idTorneoCategoria,
                    numeroRonda: { lte: numeroRonda },
                },
            },
        },
        select: {
            resultado: true,
            mesa: {
                select: {
                    idJugadorBlanco: true,
                    idJugadorNegro: true,
                },
            },
        },
    });

    // 4. Calcular stats por jugador en memoria
    const statsMap = new Map<
        number,
        { puntos: number; victorias: number; empates: number; derrotas: number; partidas_jugadas: number }
    >();

    for (const insc of inscripciones) {
        statsMap.set(insc.jugador.idJugador, {
            puntos: 0,
            victorias: 0,
            empates: 0,
            derrotas: 0,
            partidas_jugadas: 0,
        });
    }

    for (const p of partidas) {
        const { idJugadorBlanco, idJugadorNegro } = p.mesa;
        const resultado = p.resultado;

        const blanco = statsMap.get(idJugadorBlanco);
        const negro = statsMap.get(idJugadorNegro);

        if (resultado === '1-0') {
            if (blanco) { blanco.victorias++; blanco.puntos += 1; blanco.partidas_jugadas++; }
            if (negro)  { negro.derrotas++;              negro.partidas_jugadas++; }
        } else if (resultado === '0-1') {
            if (negro)  { negro.victorias++;  negro.puntos += 1;  negro.partidas_jugadas++; }
            if (blanco) { blanco.derrotas++;              blanco.partidas_jugadas++; }
        } else if (resultado === '0.5-0.5') {
            if (blanco) { blanco.empates++; blanco.puntos += 0.5; blanco.partidas_jugadas++; }
            if (negro)  { negro.empates++;  negro.puntos  += 0.5; negro.partidas_jugadas++; }
        }
    }

    // 4b. Puntos del bye solicitado y del descanso por número impar: solo de las rondas ya finalizadas
    // (igual que al guardarlos en las estadísticas al cerrar la ronda)
    const finalizadas = await prisma.ronda.findMany({
        where: { idTorneo, idTorneoCategoria, numeroRonda: { lte: numeroRonda }, estado: 'finalizada' },
        select: { numeroRonda: true },
    });
    for (const r of finalizadas) {
        for (const b of await bonificacionesDeRonda({ idTorneo, idTorneoCategoria, numeroRonda: r.numeroRonda })) {
            const stats = statsMap.get(b.idJugador);
            if (stats) stats.puntos += b.puntos;
        }
    }

    // 5. Armar resultado ordenado
    const resultado = inscripciones
        .map((insc, idx) => {
            const stats = statsMap.get(insc.jugador.idJugador) ?? {
                puntos: 0, victorias: 0, empates: 0, derrotas: 0, partidas_jugadas: 0,
            };
            return {
                idJugador: insc.jugador.idJugador,
                idTorneo,
                idTorneoCategoria,
                ...stats,
                posicion_actual: 0, // se asigna abajo tras ordenar
                excluido: insc.excluido,
                jugador: insc.jugador,
            };
        })
        .sort((a, b) => b.puntos - a.puntos || b.victorias - a.victorias || ratingSegunTipo(b.jugador, tipoRating, claseRitmo) - ratingSegunTipo(a.jugador, tipoRating, claseRitmo))
        .map((e, i) => ({ ...e, posicion_actual: i + 1 }));

    return resultado;
};

export const getEstadisticaByJugador = async (
    idJugador: number,
    idTorneo: number
) => {
    const estadistica = await prisma.estadisticaTorneo.findFirst({
        where: { idJugador, idTorneo },
        include: INCLUDE_COMPLETO,
    });
    if (!estadistica) throw new NotFoundError('Estadística no encontrada');
    return estadistica;
};

// ── CRUD manual ──────────────────────────────────────────────

export const createEstadistica = async (datos: {
    idJugador: number;
    idTorneo: number;
    idTorneoCategoria: number;
    puntos?: number;
    partidas_jugadas?: number;
    victorias?: number;
    empates?: number;
    derrotas?: number;
}) => {
    return prisma.estadisticaTorneo.create({
        data: {
            idJugador: datos.idJugador,
            idTorneo: datos.idTorneo,
            idTorneoCategoria: datos.idTorneoCategoria,
            puntos: datos.puntos ?? 0,
            partidas_jugadas: datos.partidas_jugadas ?? 0,
            victorias: datos.victorias ?? 0,
            empates: datos.empates ?? 0,
            derrotas: datos.derrotas ?? 0,
            fecha_actualizacion: new Date(),
        },
        include: INCLUDE_COMPLETO,
    });
};

export const updateEstadistica = async (
    idEstadistica: number,
    datos: {
        puntos?: number;
        partidas_jugadas?: number;
        victorias?: number;
        empates?: number;
        derrotas?: number;
        posicion_actual?: number;
    }
) => {
    const existe = await prisma.estadisticaTorneo.findUnique({
        where: { idEstadistica },
    });
    if (!existe) throw new NotFoundError('Estadística no encontrada');

    // El cuerpo llega tal cual del cliente: solo se copian los marcadores, nunca idTorneo/idJugador/idTorneoCategoria
    // (cambiarlos movería la fila a un torneo sobre el que el admin no tiene permiso).
    const { puntos, partidas_jugadas, victorias, empates, derrotas, posicion_actual } = datos;

    return prisma.estadisticaTorneo.update({
        where: { idEstadistica },
        data: { puntos, partidas_jugadas, victorias, empates, derrotas, posicion_actual, fecha_actualizacion: new Date() },
        include: INCLUDE_COMPLETO,
    });
};

export const deleteEstadistica = async (idEstadistica: number) => {
    const existe = await prisma.estadisticaTorneo.findUnique({
        where: { idEstadistica },
    });
    if (!existe) throw new NotFoundError('Estadística no encontrada');

    await prisma.estadisticaTorneo.delete({ where: { idEstadistica } });
    return { eliminado: true };
};

// ── Recalcular posiciones ────────────────────────────────────

export const recalcularPosiciones = async (
    idTorneo: number,
    idTorneoCategoria: number
) => {
    const estadisticas = await prisma.estadisticaTorneo.findMany({
        where: { idTorneo, idTorneoCategoria },
        orderBy: [{ puntos: 'desc' }, { victorias: 'desc' }],
        select: { idEstadistica: true },
    });

    // Actualizar cada posición en paralelo con Promise.all
    await Promise.all(
        estadisticas.map((est, idx) =>
            prisma.estadisticaTorneo.update({
                where: { idEstadistica: est.idEstadistica },
                data: { posicion_actual: idx + 1, fecha_actualizacion: new Date() },
            })
        )
    );

    return prisma.estadisticaTorneo.findMany({
        where: { idTorneo, idTorneoCategoria },
        orderBy: { posicion_actual: 'asc' },
        include: INCLUDE_JUGADOR,
    });
};

// ── Cargar ranking final ─────────────────────────────────────

export const cargarRankingFinal = async (
    idTorneo: number,
    idTorneoCategoria: number,
    jugadores: Array<{
        idJugador: number;
        posicion: number;
        puntos?: number;
        rating?: number;
        desempates?: Record<string, unknown>;
    }>
) => {
    const torneoCategoria = await prisma.torneoCategoria.findUnique({
        where: { idTorneoCat: idTorneoCategoria },
        select: { idTorneoCat: true, desempates: true },
    });
    if (!torneoCategoria) throw new NotFoundError('Categoría de torneo no encontrada');

    const sistemasDesempate = (torneoCategoria.desempates as unknown[]) ?? [];
    const procesados: { idJugador: number; posicion: number }[] = [];
    const errores: { jugador: unknown; error: string }[] = [];

    for (const jd of jugadores) {
        try {
            if (!jd.idJugador) throw new Error('idJugador es requerido');

            if (jd.desempates && Object.keys(jd.desempates).length !== sistemasDesempate.length) {
                throw new Error(
                    `Número de desempates (${Object.keys(jd.desempates).length}) no coincide con sistemas configurados (${sistemasDesempate.length})`
                );
            }

            // EstadisticaTorneo no tiene unique compuesto en el schema —
            // se usa findFirst + update/create explícito
            const existe = await prisma.estadisticaTorneo.findFirst({
                where: { idJugador: jd.idJugador, idTorneo, idTorneoCategoria },
                select: { idEstadistica: true },
            });

            if (existe) {
                await prisma.estadisticaTorneo.update({
                    where: { idEstadistica: existe.idEstadistica },
                    data: {
                        puntos: jd.puntos ?? undefined,
                        rating_torneo: jd.rating ?? undefined,
                        posicion_actual: jd.posicion,
                        desempates: jd.desempates as Prisma.InputJsonValue,
                        fecha_actualizacion: new Date(),
                    },
                });
            } else {
                await prisma.estadisticaTorneo.create({
                    data: {
                        idJugador: jd.idJugador,
                        idTorneo,
                        idTorneoCategoria,
                        puntos: jd.puntos ?? 0,
                        rating_torneo: jd.rating,
                        posicion_actual: jd.posicion,
                        desempates: jd.desempates as Prisma.InputJsonValue,
                        partidas_jugadas: 0,
                        victorias: 0,
                        empates: 0,
                        derrotas: 0,
                        fecha_actualizacion: new Date(),
                    },
                });
            }

            procesados.push({ idJugador: jd.idJugador, posicion: jd.posicion });
        } catch (err) {
            errores.push({ jugador: jd, error: (err as Error).message });
        }
    }

    return { procesados: procesados.length, errores: errores.length, detalles: procesados, erroresDetalle: errores };
};

// ── Lista inicial y ranking final públicos ───────────────────

/**
 * Lista inicial pública de una categoría: SIEMPRE sale de las inscripciones confirmadas, antes y después de que el
 * torneo arranque. No exige el pago completo (un pago parcial con inscripción confirmada sí aparece) ni depende de
 * `estadisticas_torneo`: esas filas solo existen para quien ya jugó, y dejarían fuera a quien aún no ha tenido partida
 * (bye o ausencia en la primera ronda, por ejemplo).
 */
export const getListaInicialPublica = async (
    idTorneo: number,
    idTorneoCategoria: number
) => {
    const torneoCategoria = await prisma.torneoCategoria.findUnique({
        where: { idTorneoCat: idTorneoCategoria },
        select: { idTorneo: true, idCategoria: true },
    });
    if (!torneoCategoria || torneoCategoria.idTorneo !== idTorneo) return [];

    const tipoRating = await obtenerTipoRatingTorneo(idTorneo);
    const claseRitmo = tipoRating === 'nacional' ? await claseDeTorneoCategoria(idTorneoCategoria) : null;

    const inscripciones = await prisma.inscripcion.findMany({
        where: {
            idTorneo,
            idCategoria: torneoCategoria.idCategoria,
            estado: 'confirmado',
        },
        select: {
            edad: true,
            jugador: {
                select: { idJugador: true, nombre: true, apellido1: true, apellido2: true, rating_estatal: true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true },
            },
        },
    });

    return inscripciones
        .map((i) => ({ ...i.jugador, rating: ratingSegunTipo(i.jugador, tipoRating, claseRitmo), jugador: { edad: i.edad } }))
        .sort((a, b) => b.rating - a.rating);
};

/**
 * Clasificación provisional pública: puntos acumulados hasta la última ronda finalizada
 * (partidas + bye + descanso). Se calcula al vuelo; NO escribe posicion_actual.
 * Sin ronda finalizada devuelve []. Los jugadores excluidos no aparecen.
 */
export const getClasificacionProvisionalPublica = async (
    idTorneo: number,
    idTorneoCategoria: number
) => {
    const ultima = await prisma.ronda.findFirst({
        where: { idTorneo, idTorneoCategoria, estado: 'finalizada' },
        orderBy: { numeroRonda: 'desc' },
        select: { numeroRonda: true },
    });
    if (!ultima) return { ronda: 0, ranking: [] };

    const tipoRating = await obtenerTipoRatingTorneo(idTorneo);
    const claseRitmo = tipoRating === 'nacional' ? await claseDeTorneoCategoria(idTorneoCategoria) : null;
    const filas = (await getEstadisticasHastaRonda(idTorneo, idTorneoCategoria, ultima.numeroRonda)).filter((f) => !f.excluido);
    const edadPor = await edadesDeInscripcion(idTorneo, filas.map((f) => f.idJugador));

    return {
        ronda: ultima.numeroRonda,
        ranking: filas.map((f, i) => ({
            idJugador: f.idJugador,
            puntos: f.puntos,
            partidas_jugadas: f.partidas_jugadas,
            victorias: f.victorias,
            empates: f.empates,
            derrotas: f.derrotas,
            posicion_actual: i + 1,
            jugador: {
                idJugador: f.jugador.idJugador,
                nombre: f.jugador.nombre,
                apellido1: f.jugador.apellido1,
                apellido2: f.jugador.apellido2,
                rating: ratingSegunTipo(f.jugador, tipoRating, claseRitmo),
                edad: edadPor.get(f.idJugador) ?? null,
            },
        })),
    };
};

/** Edad con la que se inscribió cada jugador en el torneo (idJugador → edad). */
const edadesDeInscripcion = async (idTorneo: number, idsJugador: number[]) => {
    if (idsJugador.length === 0) return new Map<number, number | null>();
    const inscripciones = await prisma.inscripcion.findMany({
        where: { idTorneo, idJugador: { in: idsJugador } },
        select: { idJugador: true, edad: true },
    });
    return new Map<number, number | null>(inscripciones.map((i) => [i.idJugador, i.edad]));
};

export const getRankingFinalPublico = async (
    idTorneo: number,
    idTorneoCategoria: number
) => {
    const torneoCategoria = await prisma.torneoCategoria.findUnique({
        where: { idTorneoCat: idTorneoCategoria },
        select: { desempates: true },
    });
    if (!torneoCategoria) throw new NotFoundError('Categoría de torneo no encontrada');

    const estadisticas = await prisma.estadisticaTorneo.findMany({
        where: {
            idTorneo,
            idTorneoCategoria,
            posicion_actual: { not: null },
        },
        select: {
            idJugador: true,
            puntos: true,
            desempates: true,
            partidas_jugadas: true,
            victorias: true,
            empates: true,
            derrotas: true,
            posicion_actual: true,
            jugador: {
                select: {
                    idJugador: true,
                    nombre: true,
                    apellido1: true,
                    apellido2: true,
                    rating_estatal: true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
                },
            },
        },
        orderBy: { posicion_actual: 'asc' },
    });

    if (estadisticas.length === 0) throw new NotFoundError('No se encontró ranking final para esta categoría');

    const edadPor = await edadesDeInscripcion(idTorneo, estadisticas.map((e) => e.idJugador));

    return {
        ranking: estadisticas.map((e) => ({
            ...e,
            jugador: { ...e.jugador, edad: edadPor.get(e.idJugador) ?? null },
            puntos: parseFloat(String(e.puntos)) || 0,
            desempates: parsearDesempates(e.desempates),
        })),
        sistemasDesempate: torneoCategoria.desempates ?? [],
    };
};