import prisma from '../config/database';
import { NotFoundError } from '../middleware/error.middleware';

/** Por qué un jugador no tiene mesa en una ronda. `descanso` = nadie lo marcó: queda libre por número impar. */
export type MotivoSinMesa = 'bye' | 'ausente' | 'descanso';

/** Lee la marca de una ronda en `inscripciones.rondas_estado` ({"3": "bye"}). */
export const marcaDeRonda = (rondasEstado: unknown, numeroRonda: number): 'bye' | 'ausente' | null => {
    if (!rondasEstado || typeof rondasEstado !== 'object') return null;
    const v = (rondasEstado as Record<string, unknown>)[String(numeroRonda)];
    return v === 'bye' || v === 'ausente' ? v : null;
};

/**
 * Jugadores confirmados de la categoría que NO tienen mesa en la ronda, con el motivo.
 * Si la ronda aún no tiene mesas solo se devuelven los marcados (todavía no hay pareos con qué comparar).
 */
export const noPareadosDeRonda = async (idTorneo: number, idTorneoCategoria: number, numeroRonda: number) => {
    const categoria = await prisma.torneoCategoria.findFirst({
        where: { idTorneoCat: idTorneoCategoria, idTorneo },
        select: { idCategoria: true },
    });
    if (!categoria) throw new NotFoundError('Categoría del torneo no encontrada');

    const ronda = await prisma.ronda.findFirst({
        where: { idTorneo, idTorneoCategoria, numeroRonda },
        select: { mesas: { select: { idJugadorBlanco: true, idJugadorNegro: true } } },
    });
    const conMesa = new Set<number>();
    ronda?.mesas.forEach((m) => { conMesa.add(m.idJugadorBlanco); conMesa.add(m.idJugadorNegro); });
    const hayMesas = conMesa.size > 0;

    const inscripciones = await prisma.inscripcion.findMany({
        where: { idTorneo, idCategoria: categoria.idCategoria, estado: 'confirmado' },
        select: {
            rondas_estado: true,
            jugador: { select: { idJugador: true, nombre: true, apellido1: true, apellido2: true } },
        },
    });

    return inscripciones
        .map((i) => ({ j: i.jugador, marca: marcaDeRonda(i.rondas_estado, numeroRonda) }))
        .filter(({ j, marca }) => !conMesa.has(j.idJugador) && (hayMesas || marca !== null))
        .map(({ j, marca }) => ({
            idJugador: j.idJugador,
            nombre: [j.nombre, j.apellido1, j.apellido2].filter(Boolean).join(' '),
            motivo: (marca ?? 'descanso') as MotivoSinMesa,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

export interface JugadorBloqueado { idJugador: number; nombre: string; rondaOrigen: number }

/**
 * Jugadores que NO pueden ser pareados en la ronda indicada: los que perdieron por incomparecencia
 * (1F-0 / 0-1F) en la ronda anterior sin haber avisado de su inasistencia. La restricción dura solo esa ronda.
 */
export const bloqueadosDeRonda = async (
    idTorneo: number,
    idTorneoCategoria: number,
    numeroRonda: number
): Promise<JugadorBloqueado[]> => {
    if (numeroRonda <= 1) return [];
    const rondaOrigen = numeroRonda - 1;
    const partidas = await prisma.partida.findMany({
        where: {
            tipo_finalizacion: 'incomparecencia',
            aviso_inasistencia: false,
            mesa: { ronda: { idTorneo, idTorneoCategoria, numeroRonda: rondaOrigen } },
        },
        select: {
            resultado: true,
            mesa: {
                select: {
                    jugador_blanco: { select: { idJugador: true, nombre: true, apellido1: true, apellido2: true } },
                    jugador_negro: { select: { idJugador: true, nombre: true, apellido1: true, apellido2: true } },
                },
            },
        },
    });
    const bloqueados: JugadorBloqueado[] = [];
    for (const p of partidas) {
        // 1-0 gana el blanco → faltó el negro; 0-1 gana el negro → faltó el blanco
        const falto = p.resultado === '1-0' ? p.mesa.jugador_negro : p.resultado === '0-1' ? p.mesa.jugador_blanco : null;
        if (falto) {
            bloqueados.push({
                idJugador: falto.idJugador,
                nombre: [falto.nombre, falto.apellido1, falto.apellido2].filter(Boolean).join(' '),
                rondaOrigen,
            });
        }
    }
    return bloqueados;
};
