import { Prisma } from '@prisma/client';
import { marcaDeRonda } from './no-pareados.service';

interface RondaRef { idTorneo: number; idTorneoCategoria: number; numeroRonda: number }

/**
 * Suma (signo 1) o resta (-1) los puntos del bye del torneo a quienes tienen marca 'bye' en la ronda.
 * Se llama al pasar la ronda a "finalizada" (+1) y al sacarla de ese estado (-1), así no se cuentan dos veces.
 * El bye solo mueve puntos: no cuenta como partida jugada, victoria, empate ni derrota.
 */
export const aplicarPuntosBye = async (tx: Prisma.TransactionClient, ronda: RondaRef, signo: 1 | -1): Promise<void> => {
    const torneo = await tx.torneo.findUnique({ where: { idTorneo: ronda.idTorneo }, select: { puntos_bye: true } });
    const puntos = Number(torneo?.puntos_bye ?? 0);
    if (!puntos) return;

    const categoria = await tx.torneoCategoria.findUnique({
        where: { idTorneoCat: ronda.idTorneoCategoria },
        select: { idCategoria: true },
    });
    if (!categoria) return;

    const inscripciones = await tx.inscripcion.findMany({
        where: { idTorneo: ronda.idTorneo, idCategoria: categoria.idCategoria, estado: 'confirmado' },
        select: { idJugador: true, rondas_estado: true },
    });

    for (const insc of inscripciones) {
        if (marcaDeRonda(insc.rondas_estado, ronda.numeroRonda) !== 'bye') continue;

        const est = await tx.estadisticaTorneo.findFirst({
            where: { idJugador: insc.idJugador, idTorneo: ronda.idTorneo, idTorneoCategoria: ronda.idTorneoCategoria },
        });
        if (!est) {
            if (signo === -1) continue;
            await tx.estadisticaTorneo.create({
                data: {
                    idJugador: insc.idJugador, idTorneo: ronda.idTorneo, idTorneoCategoria: ronda.idTorneoCategoria,
                    puntos, partidas_jugadas: 0, victorias: 0, empates: 0, derrotas: 0,
                    fecha_actualizacion: new Date(),
                },
            });
            continue;
        }
        await tx.estadisticaTorneo.update({
            where: { idEstadistica: est.idEstadistica },
            data: { puntos: Math.max(0, Number(est.puntos) + signo * puntos), fecha_actualizacion: new Date() },
        });
    }
};
