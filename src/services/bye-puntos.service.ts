import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { marcaDeRonda, noPareadosDeRonda } from './no-pareados.service';

interface RondaRef { idTorneo: number; idTorneoCategoria: number; numeroRonda: number }
export interface Bonificacion { idJugador: number; puntos: number; tipo: 'bye' | 'descanso' }

/**
 * Puntos que da una ronda SIN partida:
 *  - Bye solicitado (marca 'bye' del admin): `puntos_bye` del torneo (0.5 por defecto).
 *  - Descanso por número impar (lo deduce el sistema): `puntos_descanso` (1 por defecto), solo cuando hay
 *    exactamente UN jugador sin mesa y sin marca. Si hay varios, alguien faltó sin avisar: se marca "Ausente"
 *    o se parea, y no se regalan puntos por adivinar quién descansó.
 * El ausente avisado y el excluido no suman.
 */
export const bonificacionesDeRonda = async (ronda: RondaRef): Promise<Bonificacion[]> => {
    const torneo = await prisma.torneo.findUnique({
        where: { idTorneo: ronda.idTorneo },
        select: { puntos_bye: true, puntos_descanso: true },
    });
    const puntosBye = Number(torneo?.puntos_bye ?? 0);
    const puntosDescanso = Number(torneo?.puntos_descanso ?? 0);
    if (!puntosBye && !puntosDescanso) return [];

    const sinMesa = await noPareadosDeRonda(ronda.idTorneo, ronda.idTorneoCategoria, ronda.numeroRonda, false);

    const resultado: Bonificacion[] = [];
    if (puntosBye) {
        sinMesa.filter((j) => j.motivo === 'bye').forEach((j) => resultado.push({ idJugador: j.idJugador, puntos: puntosBye, tipo: 'bye' }));
    }
    const descansan = sinMesa.filter((j) => j.motivo === 'descanso');
    if (puntosDescanso && descansan.length === 1) {
        resultado.push({ idJugador: descansan[0].idJugador, puntos: puntosDescanso, tipo: 'descanso' });
    }
    return resultado;
};

/**
 * Suma (signo 1) o resta (-1) esos puntos a las estadísticas. Se llama al pasar la ronda a "finalizada" (+1)
 * y al sacarla de ese estado (-1), así no se cuentan dos veces. Solo mueve puntos: no cuenta como partida
 * jugada, victoria, empate ni derrota.
 */
export const aplicarPuntosBye = async (tx: Prisma.TransactionClient, ronda: RondaRef, signo: 1 | -1): Promise<void> => {
    // Si el bye/descanso se calculara con la ronda a medias se perderían marcas: el cálculo solo lee, no depende de la transacción
    const bonificaciones = await bonificacionesDeRonda(ronda);

    for (const b of bonificaciones) {
        const est = await tx.estadisticaTorneo.findFirst({
            where: { idJugador: b.idJugador, idTorneo: ronda.idTorneo, idTorneoCategoria: ronda.idTorneoCategoria },
        });
        if (!est) {
            if (signo === -1) continue;
            await tx.estadisticaTorneo.create({
                data: {
                    idJugador: b.idJugador, idTorneo: ronda.idTorneo, idTorneoCategoria: ronda.idTorneoCategoria,
                    puntos: b.puntos, partidas_jugadas: 0, victorias: 0, empates: 0, derrotas: 0,
                    fecha_actualizacion: new Date(),
                },
            });
            continue;
        }
        await tx.estadisticaTorneo.update({
            where: { idEstadistica: est.idEstadistica },
            data: { puntos: Math.max(0, Number(est.puntos) + signo * b.puntos), fecha_actualizacion: new Date() },
        });
    }
};

// Reexport para quien solo necesita saber si una inscripción tiene bye en una ronda
export { marcaDeRonda };
