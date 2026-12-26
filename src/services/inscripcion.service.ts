import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { NotFoundError, ConflictError, ForbiddenError, ValidationError } from '../middleware/error.middleware';
import {
    ActualizarInscripcionDto,
    ConfirmarPagoDto,
} from '../validations/inscripcion.validations';
import { calcularEdadParaTorneo } from '../utils/fecha.utils';

// ── Obtener por ID ───────────────────────────────────────────

export const obtenerInscripcionPorId = async (idInscripcion: number) => {
    const inscripcion = await prisma.inscripcion.findUnique({
        where: { idInscripcion },
        include: {
            jugador: {
                select: {
                    idJugador: true,
                    nombre:    true,
                    apellido1: true,
                    apellido2: true,
                    rating_estatal:    true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
                    estado:    true,
                },
            },
            torneo:    { select: { idTorneo: true, nombre: true, fecha: true, tipo_rating: true } },
            categoria: { select: { idCategoria: true, nombre: true, costo: true } },
        },
    });
    if (!inscripcion) throw new NotFoundError('Inscripción no encontrada');
    return inscripcion;
};

// ── Listar por torneo ────────────────────────────────────────

export const listarInscripcionesTorneo = async (
    idTorneo: number,
    soloConfirmados = false
) => {
    const inscripciones = await prisma.inscripcion.findMany({
        where: {
            idTorneo,
            ...(soloConfirmados && { estado: 'confirmado' }),
        },
        orderBy: { fecha_inscripcion: 'asc' },
        include: {
            jugador: {
                select: {
                    idJugador:        true,
                    nombre:           true,
                    apellido1:        true,
                    apellido2:        true,
                    telefono:         true,
                    rating_estatal:           true, rating_nacional_estandar: true, rating_nacional_rapido: true, rating_nacional_blitz: true,
                    fecha_nacimiento: true,
                },
            },
            categoria: { select: { idCategoria: true, nombre: true, costo: true } },
            torneo:    { select: { fecha: true, tipo_rating: true } },
        },
    });

    // Compatibilidad con inscripciones antiguas que no guardaron `edad`: si quedó null, se calcula al vuelo (no se persiste).
    return inscripciones.map((insc) => {
        if (insc.edad !== null || !insc.jugador.fecha_nacimiento) return insc;
        return {
            ...insc,
            edad: calcularEdadParaTorneo(insc.jugador.fecha_nacimiento, insc.torneo.fecha, 'anio_torneo'),
        };
    });
};

// ── Listar por jugador ───────────────────────────────────────

export const listarInscripcionesJugador = async (idJugador: number) => {
    return prisma.inscripcion.findMany({
        where:   { idJugador },
        orderBy: { fecha_inscripcion: 'desc' },
        include: {
            torneo: {
                select: {
                    idTorneo: true,
                    nombre:   true,
                    fecha:    true,
                    lugar:    true,
                    activo:   true,
                },
            },
            categoria: { select: { idCategoria: true, nombre: true } },
        },
    });
};

// ── Actualizar ───────────────────────────────────────────────

export const actualizarInscripcion = async (
    idInscripcion: number,
    datos: ActualizarInscripcionDto
) => {
    const inscripcion = await prisma.inscripcion.findUnique({
        where:  { idInscripcion },
        select: { idInscripcion: true, estado: true, monto_pagado: true, idTorneo: true, idJugador: true, idCategoria: true, rondas_estado: true, excluido: true },
    });
    if (!inscripcion) throw new NotFoundError('Inscripción no encontrada');

    // Bye / ausencia por ronda: las rondas deben existir en la categoría y el jugador no puede tener ya mesa en ellas
    let datosRondasEstado: { rondas_estado?: Prisma.InputJsonValue | typeof Prisma.DbNull } = {};
    if (datos.rondas_estado !== undefined) {
        const marcas = datos.rondas_estado;
        if (marcas === null || Object.keys(marcas).length === 0) {
            datosRondasEstado = { rondas_estado: Prisma.DbNull };
        } else {
            const torneoCat = inscripcion.idCategoria
                ? await prisma.torneoCategoria.findFirst({
                    where: { idTorneo: inscripcion.idTorneo, idCategoria: inscripcion.idCategoria },
                    select: { idTorneoCat: true, rondas: true },
                })
                : null;
            if (!torneoCat) throw new ValidationError('La inscripción no tiene una categoría del torneo');

            const numeros = Object.keys(marcas).map(Number);
            const fuera = numeros.find((n) => n < 1 || n > torneoCat.rondas);
            if (fuera !== undefined) throw new ValidationError(`La ronda ${fuera} no existe: la categoría tiene ${torneoCat.rondas} rondas`);

            const conMesa = await prisma.mesa.findFirst({
                where: {
                    ronda: { idTorneo: inscripcion.idTorneo, idTorneoCategoria: torneoCat.idTorneoCat, numeroRonda: { in: numeros } },
                    OR: [{ idJugadorBlanco: inscripcion.idJugador }, { idJugadorNegro: inscripcion.idJugador }],
                },
                select: { ronda: { select: { numeroRonda: true } } },
            });
            if (conMesa) throw new ConflictError(`El jugador ya tiene mesa en la ronda ${conMesa.ronda.numeroRonda}: no se puede marcar bye o ausencia`);

            datosRondasEstado = { rondas_estado: marcas };
        }

        // El bye solicitado solo se puede pedir en las rondas que el torneo permite
        const cfg = inscripcion.idCategoria
            ? await prisma.torneoCategoria.findFirst({
                where: { idTorneo: inscripcion.idTorneo, idCategoria: inscripcion.idCategoria },
                select: { bye_hasta_ronda: true, bye_primera_ronda: true },
            })
            : null;
        const previasMarcas = (inscripcion.rondas_estado ?? {}) as Record<string, string>;
        const nuevosByes = Object.entries((datosRondasEstado.rondas_estado === Prisma.DbNull ? {} : (datosRondasEstado.rondas_estado ?? {})) as Record<string, string>)
            .filter(([n, v]) => v === 'bye' && previasMarcas[n] !== 'bye')
            .map(([n]) => Number(n));
        if (nuevosByes.length > 0) {
            const hasta = cfg?.bye_hasta_ronda ?? 0;
            if (hasta === 0) throw new ValidationError('Esta categoría no permite solicitar bye');
            const fuera = nuevosByes.find((n) => n > hasta);
            if (fuera !== undefined) throw new ValidationError(`En esta categoría el bye solo se puede solicitar hasta la ronda ${hasta} (pediste la ${fuera})`);
            if (nuevosByes.includes(1) && cfg && !cfg.bye_primera_ronda) throw new ValidationError('Esta categoría no permite solicitar bye en la primera ronda');
        }

        // El bye de una ronda ya finalizada suma puntos: no se puede agregar, quitar ni cambiar
        const nuevas = (datosRondasEstado.rondas_estado === Prisma.DbNull ? {} : (datosRondasEstado.rondas_estado ?? {})) as Record<string, string>;
        const previas = (inscripcion.rondas_estado ?? {}) as Record<string, string>;
        const cambiadasConBye = [...new Set([...Object.keys(previas), ...Object.keys(nuevas)])]
            .filter((n) => previas[n] !== nuevas[n] && (previas[n] === 'bye' || nuevas[n] === 'bye'))
            .map(Number);
        if (cambiadasConBye.length > 0 && inscripcion.idCategoria) {
            const finalizada = await prisma.ronda.findFirst({
                where: {
                    idTorneo: inscripcion.idTorneo,
                    numeroRonda: { in: cambiadasConBye },
                    estado: 'finalizada',
                    torneo_categoria: { idCategoria: inscripcion.idCategoria },
                },
                select: { numeroRonda: true },
            });
            if (finalizada) throw new ConflictError(`La ronda ${finalizada.numeroRonda} ya está finalizada: no se puede modificar su bye`);
        }
    }

    // Exclusión del torneo: el motivo es obligatorio y no puede tener mesa en una ronda sin terminar
    let datosExclusion: { excluido?: boolean; motivo_exclusion?: string | null; fecha_exclusion?: Date | null } = {};
    if (datos.excluido === true && !inscripcion.excluido) {
        const motivo = datos.motivo_exclusion?.trim();
        if (!motivo) throw new ValidationError('Indica el motivo de la exclusión');

        if (inscripcion.idCategoria) {
            const mesaAbierta = await prisma.mesa.findFirst({
                where: {
                    ronda: {
                        idTorneo: inscripcion.idTorneo,
                        estado: { not: 'finalizada' },
                        torneo_categoria: { idCategoria: inscripcion.idCategoria },
                    },
                    OR: [{ idJugadorBlanco: inscripcion.idJugador }, { idJugadorNegro: inscripcion.idJugador }],
                },
                select: { ronda: { select: { numeroRonda: true } } },
            });
            if (mesaAbierta) {
                throw new ConflictError(`El jugador tiene mesa en la ronda ${mesaAbierta.ronda.numeroRonda}, que aún no termina: registra su resultado (o elimina la mesa) antes de excluirlo`);
            }
        }
        datosExclusion = { excluido: true, motivo_exclusion: motivo, fecha_exclusion: new Date() };
    } else if (datos.excluido === false && inscripcion.excluido) {
        datosExclusion = { excluido: false, motivo_exclusion: null, fecha_exclusion: null };
    }

    // Mapear 'pendiente' → 'pendiente_pago' por compatibilidad con payloads anteriores
    let estadoFinal = datos.estado;
    if ((estadoFinal as string) === 'pendiente') {
        estadoFinal = 'pendiente_pago' as typeof estadoFinal;
    }

    // Reembolso: solo existe en inscripciones canceladas. Si se reactiva, se limpia; si se
    // indica que no hubo reembolso, el monto queda en 0 (el dinero pagado se retiene).
    const quedaCancelada = (estadoFinal ?? inscripcion.estado) === 'cancelado';
    let datosReembolso: { reembolsado?: boolean; monto_reembolsado?: number } = {};
    if (!quedaCancelada) {
        datosReembolso = { reembolsado: false, monto_reembolsado: 0 };
    } else if (datos.reembolsado !== undefined) {
        const montoPagadoFinal = datos.monto_pagado ?? Number(inscripcion.monto_pagado);
        const montoReembolsado = datos.reembolsado ? (datos.monto_reembolsado ?? montoPagadoFinal) : 0;
        if (montoReembolsado > montoPagadoFinal) {
            throw new ValidationError('El monto reembolsado no puede ser mayor al monto pagado');
        }
        datosReembolso = { reembolsado: datos.reembolsado, monto_reembolsado: montoReembolsado };
    }

    return prisma.inscripcion.update({
        where: { idInscripcion },
        data:  {
            ...(datos.idCategoria    !== undefined && { idCategoria:    datos.idCategoria }),
            ...(datos.monto_pagado   !== undefined && { monto_pagado:   datos.monto_pagado }),
            ...(datos.pago_confirmado !== undefined && { pago_confirmado: datos.pago_confirmado }),
            ...(estadoFinal          !== undefined && {
                // Para este punto 'pendiente' ya se remapeó arriba — el cast
                // solo angosta el tipo, que sigue incluyendo 'pendiente' por
                // el ensanchamiento del enum en el schema Zod.
                estado: estadoFinal as 'pendiente_pago' | 'confirmado' | 'cancelado',
            }),
            ...(datos.notas          !== undefined && { notas:           datos.notas }),
            ...datosReembolso,
            ...datosRondasEstado,
            ...datosExclusion,
            fecha_actualizacion: new Date(),
        },
        include: {
            jugador:   { select: { idJugador: true, nombre: true, apellido1: true } },
            categoria: { select: { idCategoria: true, nombre: true } },
        },
    });
};

// ── Confirmar pago ───────────────────────────────────────────

export const confirmarPago = async (
    idInscripcion: number,
    datos: ConfirmarPagoDto,
    idAdminConfirmo: number
) => {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const inscripcion = await tx.inscripcion.findUnique({
            where:   { idInscripcion },
            include: { jugador: { select: { idJugador: true, estado: true } } },
        });
        if (!inscripcion)
            throw new NotFoundError('Inscripción no encontrada');
        if (inscripcion.estado === 'cancelado')
            throw new ForbiddenError('No se puede confirmar una inscripción cancelada');

        const actualizada = await tx.inscripcion.update({
            where: { idInscripcion },
            data:  {
                pago_confirmado:     true,
                monto_pagado:        datos.monto_pagado,
                estado:              'confirmado',
                idAdminConfirmo,
                fecha_confirmacion:  new Date(),
                notas:               datos.notas,
                fecha_actualizacion: new Date(),
            },
            include: {
                jugador: {
                    select: { idJugador: true, nombre: true, apellido1: true, estado: true },
                },
                categoria: { select: { idCategoria: true, nombre: true } },
            },
        });

        // Activar jugador si aún no estaba activo
        if (inscripcion.jugador.estado !== 'activo') {
            await tx.jugador.update({
                where: { idJugador: inscripcion.jugador.idJugador },
                data:  { estado: 'activo', pago_confirmado: true, actualizacion: new Date() },
            });
        }

        return actualizada;
    });
};

// ── Cancelar ─────────────────────────────────────────────────

export const cancelarInscripcion = async (
    idInscripcion: number,
    motivo?: string
) => {
    const inscripcion = await prisma.inscripcion.findUnique({
        where:  { idInscripcion },
        select: { idInscripcion: true, estado: true },
    });
    if (!inscripcion)
        throw new NotFoundError('Inscripción no encontrada');
    if (inscripcion.estado === 'cancelado')
        throw new ConflictError('La inscripción ya está cancelada');

    return prisma.inscripcion.update({
        where: { idInscripcion },
        data:  {
            estado:              'cancelado',
            pago_confirmado:     false,
            ...(motivo && { notas: motivo }),
            fecha_actualizacion: new Date(),
        },
        select: { idInscripcion: true, estado: true, idJugador: true, idTorneo: true },
    });
};