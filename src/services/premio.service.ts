import { Prisma, EstadoPremio, PremioTorneo } from '@prisma/client';
import prisma from '../config/database';
import { ConflictError, NotFoundError, ValidationError } from '../middleware/error.middleware';

/**
 * Premios de torneo: reporte, autorización y entrega.
 *
 * Los premios se configuran en `torneo_categorias.premios` y el ganador sale del ranking final
 * (`estadisticas_torneo.posicion_actual`). Solo se guarda una fila en `premios_torneo` cuando alguien
 * actúa sobre un lugar; mientras tanto el reporte se calcula al vuelo.
 */

// ── Tipos ────────────────────────────────────────────────────

export interface PremioConfigurado {
    lugar: number;
    descripcion: string;
    monto: number;
}

interface Persona {
    idJugador: number | null;
    nombre: string;
}

export interface PremioReporte extends PremioConfigurado {
    estado: EstadoPremio;
    ganador: Persona | null;
    ganadorManual: boolean;
    nota: string | null;
    /** Hay más de un jugador con esta posición en el ranking */
    empate: boolean;
    autorizadoPor: string | null;
    fechaAutorizacion: Date | null;
    entregadoPor: string | null;
    fechaEntrega: Date | null;
}

export interface ReferenciaPremio {
    idTorneoCategoria: number;
    lugar: number;
}

// ── Utilidades ───────────────────────────────────────────────

const aNumero = (texto: string) => Number(texto.replace(/,/g, ''));

/** Nombre que el panel pone por defecto a un lugar ("Primer Lugar", "4° Lugar"): repite la columna Lugar. */
const NOMBRE_GENERICO = /^(primer|segundo|tercer|cuarto|quinto|sexto|s[eé]ptimo|octavo|noveno|d[eé]cimo|(lugar )?\d+ *[°º.]?)( lugar)?$/i;

/**
 * Interpreta un premio guardado como "<premio> - <nombre del lugar>". El campo de premio del panel es texto
 * libre ("1500", "$ 3,000+ Trofeo", "Medalla"):
 *  - solo una cantidad: es el monto y el nombre del lugar describe el premio;
 *  - texto: describe el premio, y el monto es la cantidad con "$" (o la inicial seguida de "+"), si la hay.
 */
const parsearTexto = (valor: string) => {
    const corte = valor.indexOf(' - ');
    const premio = (corte >= 0 ? valor.slice(0, corte) : valor).trim();
    const nombre = corte >= 0 ? valor.slice(corte + 3).trim() : '';

    if (/^\$?\s*\d[\d,]*(\.\d+)?$/.test(premio))
        return { monto: aNumero(premio.replace(/[$\s]/g, '')), descripcion: nombre };

    const cantidad = premio.match(/\$\s*(\d[\d,]*(?:\.\d+)?)/) ?? premio.match(/^(\d[\d,]*(?:\.\d+)?)\s*\+/);
    const descripcion = [premio, NOMBRE_GENERICO.test(nombre) ? '' : nombre].filter(Boolean).join(' - ');
    return { monto: cantidad ? aNumero(cantidad[1]) : 0, descripcion };
};

/**
 * Lee el JSON de premios de una categoría. El panel guarda `{"1": "1500 - Primer Lugar"}`;
 * se admite también la forma `{"1": {"descripcion": "...", "monto": 1500}}`.
 */
export const parsearPremios = (premios: Prisma.JsonValue | null): PremioConfigurado[] => {
    if (!premios || typeof premios !== 'object' || Array.isArray(premios)) return [];

    return Object.entries(premios)
        .map(([clave, valor]) => {
            const lugar = parseInt(clave.replace(/\D/g, ''), 10);
            let descripcion = '';
            let monto = 0;

            if (typeof valor === 'string') {
                ({ descripcion, monto } = parsearTexto(valor));
            } else if (valor && typeof valor === 'object' && !Array.isArray(valor)) {
                descripcion = String(valor.descripcion ?? '');
                monto = Number(valor.monto) || 0;
            }

            return { lugar, monto, descripcion: descripcion.trim().slice(0, 255) || `Lugar ${lugar}` };
        })
        .filter((p) => Number.isInteger(p.lugar) && p.lugar > 0)
        .sort((a, b) => a.lugar - b.lugar);
};

const nombreCompleto = (j: { nombre: string; apellido1: string; apellido2: string | null }) =>
    [j.nombre, j.apellido1, j.apellido2].filter(Boolean).join(' ');

const SELECT_NOMBRE = { idJugador: true, nombre: true, apellido1: true, apellido2: true } as const;

// ── Reporte ──────────────────────────────────────────────────

export const obtenerReporte = async (idTorneo: number) => {
    const torneo = await prisma.torneo.findUnique({
        where: { idTorneo },
        select: { idTorneo: true, nombre: true, fecha: true, lugar: true, estado: true },
    });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');

    const [categorias, estadisticas, guardados, rondasAbiertas] = await Promise.all([
        prisma.torneoCategoria.findMany({
            where: { idTorneo },
            select: { idTorneoCat: true, premios: true, activo: true, categoria: { select: { nombre: true } } },
            orderBy: { idCategoria: 'asc' },
        }),
        prisma.estadisticaTorneo.findMany({
            where: { idTorneo, posicion_actual: { gt: 0 } },
            select: { idTorneoCategoria: true, posicion_actual: true, puntos: true, jugador: { select: SELECT_NOMBRE } },
            orderBy: { posicion_actual: 'asc' },
        }),
        prisma.premioTorneo.findMany({ where: { idTorneo }, include: { jugador: { select: SELECT_NOMBRE } } }),
        prisma.ronda.findMany({ where: { idTorneo, estado: { not: 'finalizada' } }, select: { idTorneoCategoria: true } }),
    ]);

    // Los usuarios del panel no tienen nombre: se identifican por su teléfono de acceso
    const idsAdmin = [...new Set(guardados.flatMap((g) => [g.idAdminAutorizo, g.idAdminEntrego]))]
        .filter((id): id is number => id !== null);
    const admins = idsAdmin.length
        ? await prisma.usuario.findMany({ where: { idUsuario: { in: idsAdmin } }, select: { idUsuario: true, telefono: true } })
        : [];
    const admin = (id: number | null | undefined) => admins.find((a) => a.idUsuario === id)?.telefono ?? null;

    const resultado = categorias.map((tc) => {
        const ranking = estadisticas.filter((e) => e.idTorneoCategoria === tc.idTorneoCat);
        const filas = guardados.filter((g) => g.idTorneoCategoria === tc.idTorneoCat);
        const configurados = tc.activo ? parsearPremios(tc.premios) : [];
        const lugares = [...new Set([...configurados.map((c) => c.lugar), ...filas.map((f) => f.lugar)])].sort((a, b) => a - b);

        const premios: PremioReporte[] = lugares.map((lugar) => {
            const config = configurados.find((c) => c.lugar === lugar);
            const fila = filas.find((f) => f.lugar === lugar);
            const enPosicion = ranking.filter((e) => e.posicion_actual === lugar);
            const cerrado = !!fila && fila.estado !== 'pendiente';

            let ganador: Persona | null = null;
            if (cerrado) {
                ganador = { idJugador: fila.idJugador, nombre: fila.nombre_ganador ?? 'Jugador eliminado' };
            } else if (fila?.ganador_manual) {
                ganador = fila.jugador ? { idJugador: fila.jugador.idJugador, nombre: nombreCompleto(fila.jugador) } : null;
            } else if (enPosicion[0]) {
                ganador = { idJugador: enPosicion[0].jugador.idJugador, nombre: nombreCompleto(enPosicion[0].jugador) };
            }

            return {
                lugar,
                // Lo autorizado conserva premio y monto del momento; lo pendiente sigue la configuración vigente
                descripcion: cerrado ? fila.descripcion : config?.descripcion ?? fila?.descripcion ?? `Lugar ${lugar}`,
                monto: cerrado ? Number(fila.monto) : config?.monto ?? Number(fila?.monto ?? 0),
                estado: fila?.estado ?? 'pendiente',
                ganador,
                ganadorManual: fila?.ganador_manual ?? false,
                nota: fila?.nota ?? null,
                empate: !cerrado && !fila?.ganador_manual && enPosicion.length > 1,
                autorizadoPor: admin(fila?.idAdminAutorizo),
                fechaAutorizacion: fila?.fecha_autorizacion ?? null,
                entregadoPor: admin(fila?.idAdminEntrego),
                fechaEntrega: fila?.fecha_entrega ?? null,
            };
        });

        return {
            idTorneoCategoria: tc.idTorneoCat,
            nombre: tc.categoria.nombre,
            hayRanking: ranking.length > 0,
            // Cada categoría puede terminar antes que el resto: su ranking final cargado basta para autorizar
            autorizable: torneo.estado !== 'cancelado' && (torneo.estado === 'finalizado' || ranking.length > 0),
            rondasSinFinalizar: rondasAbiertas.filter((r) => r.idTorneoCategoria === tc.idTorneoCat).length,
            candidatos: ranking.map((e) => ({
                idJugador: e.jugador.idJugador,
                nombre: nombreCompleto(e.jugador),
                posicion: e.posicion_actual!,
                puntos: Number(e.puntos),
            })),
            premios,
        };
    }).filter((c) => c.premios.length > 0);

    return { torneo, categorias: resultado };
};

type Reporte = Awaited<ReturnType<typeof obtenerReporte>>;

const buscarPremio = (reporte: Reporte, ref: ReferenciaPremio) => {
    const categoria = reporte.categorias.find((c) => c.idTorneoCategoria === ref.idTorneoCategoria);
    const premio = categoria?.premios.find((p) => p.lugar === ref.lugar);
    if (!categoria || !premio) throw new NotFoundError('Premio no encontrado en este torneo');
    return { categoria, premio };
};

const claveFila = (ref: ReferenciaPremio) => ({
    idTorneoCategoria_lugar: { idTorneoCategoria: ref.idTorneoCategoria, lugar: ref.lugar },
});

// ── Ganador manual (antes de autorizar) ──────────────────────

export const cambiarGanador = async (
    idTorneo: number,
    ref: ReferenciaPremio,
    idJugador: number,
    nota: string
) => {
    const reporte = await obtenerReporte(idTorneo);
    const { categoria, premio } = buscarPremio(reporte, ref);
    if (premio.estado !== 'pendiente')
        throw new ConflictError('El premio ya está autorizado: revierte la autorización para cambiar el ganador');

    const candidato = categoria.candidatos.find((c) => c.idJugador === idJugador);
    if (!candidato) throw new ValidationError('El jugador no está en el ranking final de esta categoría');

    const datos = {
        idJugador,
        nombre_ganador: candidato.nombre,
        descripcion: premio.descripcion,
        monto: premio.monto,
        ganador_manual: true,
        nota,
    };
    await prisma.premioTorneo.upsert({
        where: claveFila(ref),
        create: { idTorneo, ...ref, ...datos },
        update: datos,
    });
    return obtenerReporte(idTorneo);
};

/** Quita el ganador manual: el lugar vuelve a salir del ranking final. */
export const restaurarGanador = async (idTorneo: number, ref: ReferenciaPremio) => {
    const { count } = await prisma.premioTorneo.deleteMany({ where: { idTorneo, ...ref, estado: 'pendiente' } });
    if (count === 0) throw new ConflictError('No hay un cambio de ganador pendiente que quitar');
    return obtenerReporte(idTorneo);
};

// ── Autorizar (todo o nada) ──────────────────────────────────

export const autorizar = async (
    idTorneo: number,
    idUsuario: number,
    solicitados: (ReferenciaPremio & { idJugador: number })[]
) => {
    const reporte = await obtenerReporte(idTorneo);
    // Jugadores que ya tienen un premio autorizado o entregado, por categoría (incluye lo que viene en esta petición)
    const premiados = new Set<string>();
    for (const c of reporte.categorias) {
        for (const p of c.premios) {
            if (p.estado !== 'pendiente' && p.ganador?.idJugador) premiados.add(`${c.idTorneoCategoria}:${p.ganador.idJugador}`);
        }
    }

    // Primero se valida todo: si un solo premio falla, no se escribe ninguno
    const validados = solicitados.map((ref) => {
        const { categoria, premio } = buscarPremio(reporte, ref);
        const etiqueta = `${categoria.nombre}, lugar ${ref.lugar}`;
        if (!categoria.autorizable)
            throw new ValidationError(`${etiqueta}: carga el ranking final de la categoría o finaliza el torneo para autorizar`);
        if (premio.estado !== 'pendiente') throw new ConflictError(`${etiqueta}: el premio ya estaba autorizado`);
        if (!premio.ganador?.idJugador) throw new ValidationError(`${etiqueta}: no hay ganador`);
        // El ranking pudo recargarse mientras el admin revisaba: no se autoriza un ganador distinto al que vio
        if (premio.ganador.idJugador !== ref.idJugador)
            throw new ConflictError(`${etiqueta}: el ganador cambió, revisa el reporte actualizado`);

        const clave = `${ref.idTorneoCategoria}:${ref.idJugador}`;
        if (premiados.has(clave))
            throw new ValidationError(`${etiqueta}: ${premio.ganador.nombre} ya tiene otro premio en esta categoría`);
        premiados.add(clave);

        const datos = {
            idJugador: ref.idJugador,
            nombre_ganador: premio.ganador.nombre,
            descripcion: premio.descripcion,
            monto: premio.monto,
            estado: 'autorizado' as const,
            idAdminAutorizo: idUsuario,
            fecha_autorizacion: new Date(),
        };
        return { donde: { idTorneoCategoria: ref.idTorneoCategoria, lugar: ref.lugar }, datos };
    });

    await prisma.$transaction(validados.map(({ donde, datos }) => prisma.premioTorneo.upsert({
        where: claveFila(donde),
        create: { idTorneo, ...donde, ...datos },
        update: datos,
    })));
    return obtenerReporte(idTorneo);
};

// ── Entrega y reversión ──────────────────────────────────────

const filaGuardada = async (idTorneo: number, ref: ReferenciaPremio): Promise<PremioTorneo> => {
    const fila = await prisma.premioTorneo.findFirst({ where: { idTorneo, ...ref } });
    if (!fila) throw new NotFoundError('Este premio todavía no se ha autorizado');
    return fila;
};

export const marcarEntregado = async (idTorneo: number, ref: ReferenciaPremio, idUsuario: number) => {
    const { count } = await prisma.premioTorneo.updateMany({
        where: { idTorneo, ...ref, estado: 'autorizado' },
        data: { estado: 'entregado', idAdminEntrego: idUsuario, fecha_entrega: new Date() },
    });
    if (count === 0) throw new ConflictError('Solo se puede entregar un premio autorizado');
    return obtenerReporte(idTorneo);
};

/** Un paso atrás: entregado → autorizado, o autorizado → pendiente. */
export const revertir = async (idTorneo: number, ref: ReferenciaPremio) => {
    const fila = await filaGuardada(idTorneo, ref);

    if (fila.estado === 'entregado') {
        await prisma.premioTorneo.update({
            where: { idPremio: fila.idPremio },
            data: { estado: 'autorizado', idAdminEntrego: null, fecha_entrega: null },
        });
    } else if (fila.estado === 'autorizado') {
        if (fila.ganador_manual) {
            await prisma.premioTorneo.update({
                where: { idPremio: fila.idPremio },
                data: { estado: 'pendiente', idAdminAutorizo: null, fecha_autorizacion: null },
            });
        } else {
            await prisma.premioTorneo.delete({ where: { idPremio: fila.idPremio } });
        }
    } else {
        throw new ConflictError('El premio está pendiente: no hay nada que revertir');
    }
    return obtenerReporte(idTorneo);
};
