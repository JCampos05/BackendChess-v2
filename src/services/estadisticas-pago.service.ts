import { Prisma } from '@prisma/client';
import prisma from '../config/database';

// ── Helpers ──────────────────────────────────────────────────

/**
 * Torneos asignados a un adminTorneo (para acotar las estadísticas a lo
 * que le corresponde ver — sin esto, cualquier adminTorneo autenticado
 * podía pedir estadísticas de CUALQUIER torneo, o de todos agregados,
 * pasando o no `idTorneo`).
 */
export const obtenerTorneosAsignados = async (idUsuario: number): Promise<number[]> => {
    const asignaciones = await prisma.usuarioTorneo.findMany({
        where: { idUsuario, activo: true },
        select: { idTorneo: true },
    });
    return asignaciones.map((a) => a.idTorneo);
};

/** Construye el filtro where (sin acotar por estado) para inscripciones según los parámetros */
const buildWhereBase = (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
}): Prisma.InscripcionWhereInput => {
    const { idTorneo, idTorneoIn, fechaInicio, fechaFin } = params;

    const fechaFilter: Prisma.InscripcionWhereInput =
        fechaInicio && fechaFin
            ? {
                fecha_inscripcion: {
                    gte: new Date(fechaInicio),
                    lte: new Date(`${fechaFin}T23:59:59`),
                },
            }
            : {};

    if (idTorneo) {
        return { idTorneo, ...fechaFilter };
    }
    if (idTorneoIn) {
        return { idTorneo: { in: idTorneoIn }, ...fechaFilter };
    }
    return fechaFilter;
};

/**
 * Las canceladas no cuentan como inscritas ni en lo recaudado (igual que en Inscripciones del torneo):
 * su dinero se informa aparte, ver `cancelaciones`.
 */
const buildWhere = (params: Parameters<typeof buildWhereBase>[0]): Prisma.InscripcionWhereInput => ({
    ...buildWhereBase(params),
    estado: { not: 'cancelado' },
});

type FilaCancelada = { monto_pagado: unknown; reembolsado: boolean; monto_reembolsado: unknown };

/** Totales de las canceladas: lo devuelto (reembolsado) y lo que el comité conserva (pagado - reembolsado). */
const totalizarCancelaciones = (filas: FilaCancelada[]) => {
    const pagado = filas.reduce((s, f) => s + (Number(f.monto_pagado) || 0), 0);
    const reembolsado = filas.reduce((s, f) => s + (Number(f.monto_reembolsado) || 0), 0);
    return {
        cantidad: filas.length,
        con_reembolso: filas.filter((f) => f.reembolsado).length,
        pagado,
        reembolsado,
        retenido: Math.max(pagado - reembolsado, 0),
    };
};

const SELECT_CANCELADA = { monto_pagado: true, reembolsado: true, monto_reembolsado: true } as const;

// ── Estadísticas generales de pagos ─────────────────────────

export const getEstadisticasGenerales = async (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
}) => {
    const where = buildWhere(params);

    // Inscripciones activas con su categoría para comparar monto vs costo
    const inscripciones = await prisma.inscripcion.findMany({
        where,
        select: {
            monto_pagado: true,
            categoria: { select: { costo: true } },
        },
    });

    const canceladas = await prisma.inscripcion.findMany({
        where: { ...buildWhereBase(params), estado: 'cancelado' },
        select: SELECT_CANCELADA,
    });

    let pagosCompletos = 0;
    let pagosParciales = 0;
    let sinPago = 0;
    let totalRecaudado = 0;
    let totalEsperado = 0;
    let sumaPagosConMonto = 0;
    let contadorConMonto = 0;

    for (const i of inscripciones) {
        const pagado = Number(i.monto_pagado) || 0;
        const costo = Number(i.categoria?.costo) || 0;

        totalRecaudado += pagado;
        totalEsperado += costo;

        if (pagado >= costo && costo > 0) pagosCompletos++;
        else if (pagado > 0 && pagado < costo) pagosParciales++;
        else sinPago++;

        if (pagado > 0) { sumaPagosConMonto += pagado; contadorConMonto++; }
    }

    const promedioPago = contadorConMonto > 0 ? sumaPagosConMonto / contadorConMonto : 0;

    return {
        total_inscripciones: inscripciones.length,
        cancelaciones: totalizarCancelaciones(canceladas),
        pagos_completos: pagosCompletos,
        pagos_parciales: pagosParciales,
        sin_pago: sinPago,
        total_recaudado: totalRecaudado,
        total_esperado: totalEsperado,
        promedio_pago: parseFloat(promedioPago.toFixed(2)),
        porcentaje_recaudacion:
            totalEsperado > 0
                ? parseFloat(((totalRecaudado / totalEsperado) * 100).toFixed(2))
                : 0,
    };
};

// ── Estadísticas por categoría ───────────────────────────────

export const getEstadisticasPorCategoria = async (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
}) => {
    const where = buildWhere(params);

    // Categorías únicas con inscripciones
    const categorias = await prisma.categoria.findMany({
        where: { inscripciones: { some: where } },
        select: {
            idCategoria: true,
            nombre: true,
            costo: true,
            inscripciones: {
                where,
                select: { monto_pagado: true },
            },
        },
    });

    return categorias
        .map((cat) => {
            const costo = Number(cat.costo);
            let pagosCompletos = 0;
            let pagosParciales = 0;
            let sinPago = 0;
            let totalRecaudado = 0;

            for (const i of cat.inscripciones) {
                const pagado = Number(i.monto_pagado) || 0;
                totalRecaudado += pagado;
                if (pagado >= costo && costo > 0) pagosCompletos++;
                else if (pagado > 0 && pagado < costo) pagosParciales++;
                else sinPago++;
            }

            const totalEsperado = costo * cat.inscripciones.length;

            return {
                idCategoria: cat.idCategoria,
                categoria: cat.nombre,
                costo_categoria: costo,
                total_inscripciones: cat.inscripciones.length,
                pagos_completos: pagosCompletos,
                pagos_parciales: pagosParciales,
                sin_pago: sinPago,
                total_recaudado: totalRecaudado,
                total_esperado: totalEsperado,
                porcentaje_recaudacion:
                    totalEsperado > 0
                        ? parseFloat(((totalRecaudado / totalEsperado) * 100).toFixed(2))
                        : 0,
            };
        })
        .sort((a, b) => b.total_recaudado - a.total_recaudado);
};

// ── Estadísticas por torneo ──────────────────────────────────

export const getEstadisticasPorTorneo = async (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
}) => {
    const torneoWhere: Prisma.TorneoWhereInput = params.idTorneo
        ? { idTorneo: params.idTorneo }
        : params.idTorneoIn
            ? { idTorneo: { in: params.idTorneoIn } }
            : params.fechaInicio && params.fechaFin
                ? {
                    fecha: {
                        gte: new Date(params.fechaInicio),
                        lte: new Date(params.fechaFin),
                    },
                }
                : {};

    const torneos = await prisma.torneo.findMany({
        where: { ...torneoWhere, inscripciones: { some: {} } },
        select: {
            idTorneo: true,
            nombre: true,
            fecha: true,
            lugar: true,
            inscripciones: {
                where: { estado: { not: 'cancelado' } },
                select: {
                    monto_pagado: true,
                    categoria: { select: { costo: true } },
                },
            },
        },
        orderBy: { fecha: 'desc' },
    });

    const canceladasTorneos = await prisma.inscripcion.findMany({
        where: { idTorneo: { in: torneos.map((t) => t.idTorneo) }, estado: 'cancelado' },
        select: { idTorneo: true, ...SELECT_CANCELADA },
    });

    return torneos.map((t) => {
        let pagosCompletos = 0;
        let pagosParciales = 0;
        let totalRecaudado = 0;
        let totalEsperado = 0;

        for (const i of t.inscripciones) {
            const pagado = Number(i.monto_pagado) || 0;
            const costo = Number(i.categoria?.costo) || 0;
            totalRecaudado += pagado;
            totalEsperado += costo;
            if (pagado >= costo && costo > 0) pagosCompletos++;
            else if (pagado > 0 && pagado < costo) pagosParciales++;
        }

        return {
            idTorneo: t.idTorneo,
            torneo: t.nombre,
            fecha: t.fecha,
            lugar: t.lugar,
            total_inscripciones: t.inscripciones.length,
            cancelaciones: totalizarCancelaciones(canceladasTorneos.filter((c) => c.idTorneo === t.idTorneo)),
            pagos_completos: pagosCompletos,
            pagos_parciales: pagosParciales,
            total_recaudado: totalRecaudado,
            total_esperado: totalEsperado,
            porcentaje_recaudacion:
                totalEsperado > 0
                    ? parseFloat(((totalRecaudado / totalEsperado) * 100).toFixed(2))
                    : 0,
        };
    });
};

// ── Evolución temporal ───────────────────────────────────────

export const getEvolucionTemporal = async (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
    agrupacion?: 'dia' | 'semana' | 'mes' | 'anio';
}) => {
    const { idTorneo, idTorneoIn, agrupacion = 'mes' } = params;
    let { fechaInicio, fechaFin } = params;

    // Si hay un único torneo, usar sus fechas como rango
    if (idTorneo && (!fechaInicio || !fechaFin)) {
        const torneo = await prisma.torneo.findUnique({
            where: { idTorneo },
            select: { fecha_creacion: true, cierre_inscripciones: true, fecha: true },
        });
        if (torneo) {
            fechaInicio = (torneo.fecha_creacion ?? torneo.fecha).toISOString().split('T')[0];
            fechaFin = (torneo.cierre_inscripciones ?? torneo.fecha).toISOString().split('T')[0];
        }
    }

    const where = buildWhere({ idTorneo, idTorneoIn, fechaInicio, fechaFin });

    const inscripciones = await prisma.inscripcion.findMany({
        where,
        select: {
            fecha_inscripcion: true,
            monto_pagado: true,
            categoria: { select: { costo: true } },
        },
        orderBy: { fecha_inscripcion: 'asc' },
    });

    // Agrupar en memoria según la agrupación solicitada
    const getKey = (fecha: Date | null): string => {
        if (!fecha) return 'sin-fecha';
        const d = new Date(fecha);
        if (agrupacion === 'dia') return d.toISOString().split('T')[0];
        if (agrupacion === 'semana') {
            // ISO week: año + número de semana
            const tmp = new Date(d);
            tmp.setHours(0, 0, 0, 0);
            tmp.setDate(tmp.getDate() + 4 - (tmp.getDay() || 7));
            const yearStart = new Date(tmp.getFullYear(), 0, 1);
            const weekNo = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
            return `${tmp.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
        }
        if (agrupacion === 'anio') return String(d.getFullYear());
        // mes (default)
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };

    const mapa = new Map<string, {
        periodo: string;
        total_inscripciones: number;
        pagos_completos: number;
        pagos_parciales: number;
        total_recaudado: number;
        total_esperado: number;
    }>();

    for (const i of inscripciones) {
        const key = getKey(i.fecha_inscripcion);
        const entry = mapa.get(key) ?? {
            periodo: key,
            total_inscripciones: 0,
            pagos_completos: 0,
            pagos_parciales: 0,
            total_recaudado: 0,
            total_esperado: 0,
        };
        const pagado = Number(i.monto_pagado) || 0;
        const costo = Number(i.categoria?.costo) || 0;

        entry.total_inscripciones++;
        entry.total_recaudado += pagado;
        entry.total_esperado += costo;
        if (pagado >= costo && costo > 0) entry.pagos_completos++;
        else if (pagado > 0 && pagado < costo) entry.pagos_parciales++;

        mapa.set(key, entry);
    }

    return Array.from(mapa.values()).sort((a, b) => a.periodo.localeCompare(b.periodo));
};

// ── Comparativa anual ────────────────────────────────────────

export const getComparativaAnual = async (params: { idTorneo?: number; idTorneoIn?: number[] }) => {
    const where: Prisma.InscripcionWhereInput = {
        estado: { not: 'cancelado' },
        ...(params.idTorneo
            ? { idTorneo: params.idTorneo }
            : params.idTorneoIn
                ? { idTorneo: { in: params.idTorneoIn } }
                : {}),
    };

    const inscripciones = await prisma.inscripcion.findMany({
        where,
        select: { fecha_inscripcion: true, monto_pagado: true },
        orderBy: { fecha_inscripcion: 'asc' },
    });

    const porAnio = new Map<number, { total_inscripciones: number; total_recaudado: number; suma_pagos: number; count_con_pago: number }>();

    for (const i of inscripciones) {
        if (!i.fecha_inscripcion) continue;
        const anio = new Date(i.fecha_inscripcion).getFullYear();
        const pagado = Number(i.monto_pagado) || 0;
        const entry = porAnio.get(anio) ?? { total_inscripciones: 0, total_recaudado: 0, suma_pagos: 0, count_con_pago: 0 };
        entry.total_inscripciones++;
        entry.total_recaudado += pagado;
        if (pagado > 0) { entry.suma_pagos += pagado; entry.count_con_pago++; }
        porAnio.set(anio, entry);
    }

    return Array.from(porAnio.entries())
        .sort((a, b) => b[0] - a[0])
        .slice(0, 5)
        .map(([anio, e]) => ({
            anio,
            total_inscripciones: e.total_inscripciones,
            total_recaudado: e.total_recaudado,
            promedio_pago: e.count_con_pago > 0 ? parseFloat((e.suma_pagos / e.count_con_pago).toFixed(2)) : 0,
        }));
};
// ── Detalle de cancelaciones y reembolsos ────────────────────

/** Lista de inscripciones canceladas con lo pagado, lo reembolsado y lo retenido. */
export const getCancelaciones = async (params: {
    idTorneo?: number;
    idTorneoIn?: number[];
    fechaInicio?: string;
    fechaFin?: string;
}) => {
    const canceladas = await prisma.inscripcion.findMany({
        where: { ...buildWhereBase(params), estado: 'cancelado' },
        select: {
            idInscripcion: true,
            folio: true,
            fecha_inscripcion: true,
            monto_pagado: true,
            reembolsado: true,
            monto_reembolsado: true,
            jugador: { select: { nombre: true, apellido1: true, apellido2: true } },
            categoria: { select: { nombre: true } },
            torneo: { select: { nombre: true } },
        },
    });

    return canceladas
        .map((c) => {
            const pagado = Number(c.monto_pagado) || 0;
            const reembolsado = Number(c.monto_reembolsado) || 0;
            return {
                idInscripcion: c.idInscripcion,
                nombre: [c.jugador.nombre, c.jugador.apellido1, c.jugador.apellido2].filter(Boolean).join(' '),
                categoria: c.categoria?.nombre ?? 'Sin categoría',
                torneo: c.torneo.nombre,
                folio: c.folio,
                fecha_inscripcion: c.fecha_inscripcion,
                monto_pagado: pagado,
                reembolsado: c.reembolsado,
                monto_reembolsado: reembolsado,
                retenido: Math.max(pagado - reembolsado, 0),
            };
        })
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};
