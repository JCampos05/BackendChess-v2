import prisma from '../config/database';
import { cierreAFecha } from '../utils/fecha.utils';
import {
    NotFoundError,
    ValidationError,
} from '../middleware/error.middleware';
import { Prisma } from '@prisma/client';

// ─── TIPOS ────────────────────────────────────────────────────────────────────

export interface UpsertTorneoCategoriaDto {
    idTorneo: number;
    idCategoria: number;
    rondas?: number;
    ritmo_juego?: string | null;
    sistema_competencia?: string | null;
    calendario?: object | null;
    premios?: object | null;
    desempates?: object | null;
    activo?: boolean;
    cierre_inscripciones?: Date | string | null;
    cupo_maximo?: number | null;
    /** Hasta qué ronda se puede solicitar bye (0 = no se permite) y si vale en la ronda 1. */
    bye_hasta_ronda?: number;
    bye_primera_ronda?: boolean;
}

// ─── INCLUDE BASE ─────────────────────────────────────────────────────────────

const includeCategoria = {
    categoria: {
        select: {
            idCategoria: true,
            nombre: true,
            costo: true,
            edadMinima: true,
            edadMaxima: true,
            anioNacimientoDesde: true,
            anioNacimientoHasta: true,
            tipo_validacion_edad: true,
        },
    },
};

// ─── SERVICE ──────────────────────────────────────────────────────────────────

export async function upsertTorneoCategoria(dto: UpsertTorneoCategoriaDto) {
    const {
        idTorneo, idCategoria, rondas, ritmo_juego, sistema_competencia,
        calendario, premios, desempates, activo, cierre_inscripciones, cupo_maximo,
        bye_hasta_ronda, bye_primera_ronda,
    } = dto;

    const torneo = await prisma.torneo.findUnique({ where: { idTorneo } });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');

    const categoria = await prisma.categoria.findUnique({ where: { idCategoria } });
    if (!categoria) throw new NotFoundError('Categoría no encontrada');

    if (rondas !== undefined && rondas < 1)
        throw new ValidationError('Las rondas deben ser un número mayor o igual a 1');

    const existente = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
    });

    // El bye solo puede pedirse dentro de las rondas de ESTA categoría
    const rondasFinal = rondas ?? existente?.rondas ?? 5;
    const byeFinal = bye_hasta_ronda ?? existente?.bye_hasta_ronda ?? 0;
    if (byeFinal < 0 || byeFinal > rondasFinal)
        throw new ValidationError(`El bye solo puede solicitarse hasta la última ronda de la categoría (${rondasFinal})`);

    if (existente) {
        const updated = await prisma.torneoCategoria.update({
            where: { idTorneoCat: existente.idTorneoCat! },
            data: {
                ...(rondas !== undefined && { rondas }),
                ...(ritmo_juego !== undefined && { ritmo_juego: ritmo_juego?.trim() ?? null }),
                ...(sistema_competencia !== undefined && {
                    sistema_competencia: sistema_competencia?.trim() ?? null,
                }),
                // null se persiste explícitamente; undefined omite el campo (sin cambio)
                ...(calendario !== undefined && { calendario: calendario ?? Prisma.JsonNull }),
                ...(premios !== undefined && { premios: premios ?? Prisma.JsonNull }),
                ...(desempates !== undefined && { desempates: desempates ?? Prisma.JsonNull }),
                ...(activo !== undefined && { activo }),
                ...(cierre_inscripciones !== undefined && {
                    cierre_inscripciones: cierre_inscripciones ? cierreAFecha(cierre_inscripciones as string) : null,
                }),
                ...(cupo_maximo !== undefined && { cupo_maximo: cupo_maximo ?? null }),
                ...(bye_hasta_ronda !== undefined && { bye_hasta_ronda }),
                ...(bye_primera_ronda !== undefined && { bye_primera_ronda }),
            },
            include: includeCategoria,
        });
        return { data: updated, created: false };
    }

    const created = await prisma.torneoCategoria.create({
        data: {
            idTorneo,
            idCategoria,
            rondas: rondas ?? 5,
            ritmo_juego: ritmo_juego?.trim() ?? null,
            sistema_competencia: sistema_competencia?.trim() ?? null,
            // En create: null se persiste; undefined deja el default de la BD
            calendario: calendario ?? undefined,
            premios: premios ?? undefined,
            desempates: desempates ?? undefined,
            activo: activo ?? true,
            cierre_inscripciones: cierre_inscripciones ? cierreAFecha(cierre_inscripciones as string) : undefined,
            cupo_maximo: cupo_maximo ?? undefined,
            bye_hasta_ronda: bye_hasta_ronda ?? 0,
            bye_primera_ronda: bye_primera_ronda ?? true,
        },
        include: includeCategoria,
    });
    return { data: created, created: true };
}

export async function getCategoriasByTorneo(idTorneo: number) {
    return prisma.torneoCategoria.findMany({
        where: { idTorneo },
        include: includeCategoria,
        orderBy: { categoria: { nombre: 'asc' } },
    });
}

export async function getTorneoCategoria(idTorneo: number, idCategoria: number) {
    const tc = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
        include: {
            ...includeCategoria,
            torneo: {
                select: {
                    idTorneo: true,
                    nombre: true,
                    lugar: true,
                    direccion: true,
                    fecha: true,
                },
            },
        },
    });
    if (!tc) throw new NotFoundError('Configuración no encontrada');
    return tc;
}

export async function deleteTorneoCategoria(idTorneo: number, idCategoria: number) {
    const tc = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
    });
    if (!tc) throw new NotFoundError('Configuración no encontrada');
    // Borrar la categoría arrastraría el registro de premios autorizados o entregados
    const premiosCerrados = await prisma.premioTorneo.count({
        where: { idTorneoCategoria: tc.idTorneoCat, estado: { not: 'pendiente' } },
    });
    if (premiosCerrados > 0)
        throw new ValidationError('La categoría tiene premios autorizados: desactívala en lugar de eliminarla');
    await prisma.torneoCategoria.delete({ where: { idTorneoCat: tc.idTorneoCat } });
}

export async function toggleActiveTorneoCategoria(
    idTorneo: number,
    idCategoria: number,
    activo?: boolean,
) {
    const tc = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
    });
    if (!tc) throw new NotFoundError('Configuración no encontrada');

    const nuevoEstado = activo !== undefined ? activo : !tc.activo;
    return prisma.torneoCategoria.update({
        where: { idTorneoCat: tc.idTorneoCat },
        data: { activo: nuevoEstado },
        include: includeCategoria,
    });
}