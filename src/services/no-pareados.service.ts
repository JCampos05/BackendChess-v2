import prisma from '../config/database';
import { NotFoundError } from '../middleware/error.middleware';

/** Por qué un jugador no tiene mesa en una ronda. `descanso` = nadie lo marcó: queda libre por número impar. */
export type MotivoSinMesa = 'bye' | 'ausente' | 'descanso' | 'excluido';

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
export const noPareadosDeRonda = async (
    idTorneo: number,
    idTorneoCategoria: number,
    numeroRonda: number,
    /** El panel los ve como "Excluido"; la consulta pública los omite (no son un descanso de la ronda). */
    incluirExcluidos = true
) => {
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
            excluido: true,
            jugador: { select: { idJugador: true, nombre: true, apellido1: true, apellido2: true } },
        },
    });

    return inscripciones
        .map((i) => ({ j: i.jugador, excluido: i.excluido, marca: marcaDeRonda(i.rondas_estado, numeroRonda) }))
        .filter(({ j, excluido, marca }) => {
            if (conMesa.has(j.idJugador)) return false;
            if (excluido) return incluirExcluidos && hayMesas;
            return hayMesas || marca !== null;
        })
        .map(({ j, excluido, marca }) => ({
            idJugador: j.idJugador,
            nombre: [j.nombre, j.apellido1, j.apellido2].filter(Boolean).join(' '),
            motivo: (excluido ? 'excluido' : (marca ?? 'descanso')) as MotivoSinMesa,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

export interface JugadorBloqueado {
    idJugador: number;
    nombre: string;
    motivo: 'incomparecencia' | 'excluido';
    /** Ronda en la que faltó (solo incomparecencia). */
    rondaOrigen?: number;
    /** Motivo escrito al excluirlo (solo excluido). */
    detalle?: string | null;
}

/**
 * Jugadores que NO pueden ser pareados en la ronda indicada: los que perdieron por incomparecencia
 * (1F-0 / 0-1F) en la ronda anterior sin haber avisado (dura solo esa ronda) y los excluidos del torneo (todas las rondas).
 */
export const bloqueadosDeRonda = async (
    idTorneo: number,
    idTorneoCategoria: number,
    numeroRonda: number
): Promise<JugadorBloqueado[]> => {
    const bloqueados: JugadorBloqueado[] = [];

    const categoria = await prisma.torneoCategoria.findFirst({
        where: { idTorneoCat: idTorneoCategoria, idTorneo },
        select: { idCategoria: true },
    });
    if (categoria) {
        const excluidos = await prisma.inscripcion.findMany({
            where: { idTorneo, idCategoria: categoria.idCategoria, estado: { not: 'cancelado' }, excluido: true },
            select: {
                motivo_exclusion: true,
                jugador: { select: { idJugador: true, nombre: true, apellido1: true, apellido2: true } },
            },
        });
        for (const e of excluidos) {
            bloqueados.push({
                idJugador: e.jugador.idJugador,
                nombre: [e.jugador.nombre, e.jugador.apellido1, e.jugador.apellido2].filter(Boolean).join(' '),
                motivo: 'excluido',
                detalle: e.motivo_exclusion,
            });
        }
    }

    if (numeroRonda <= 1) return bloqueados;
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
    for (const p of partidas) {
        // 1-0 gana el blanco → faltó el negro; 0-1 gana el negro → faltó el blanco
        const falto = p.resultado === '1-0' ? p.mesa.jugador_negro : p.resultado === '0-1' ? p.mesa.jugador_blanco : null;
        if (falto) {
            bloqueados.push({
                idJugador: falto.idJugador,
                nombre: [falto.nombre, falto.apellido1, falto.apellido2].filter(Boolean).join(' '),
                motivo: 'incomparecencia',
                rondaOrigen,
            });
        }
    }
    return bloqueados;
};
