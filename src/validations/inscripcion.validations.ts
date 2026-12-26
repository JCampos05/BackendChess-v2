import { z } from 'zod';

export const actualizarInscripcionSchema = z.object({
    idCategoria: z.number().int().positive().optional(),
    monto_pagado: z.number().min(0).optional(),
    pago_confirmado: z.boolean().optional(),
    // Schema v2.1.0: pendiente_pago | confirmado | cancelado. 'pendiente' se
    // acepta también — el service (actualizarInscripcion) lo remapea a
    // 'pendiente_pago' por compatibilidad con el <select> de
    // edicion-inscripcion.ts, que todavía manda el valor viejo. Sin esto
    // aquí, ese remapeo nunca se alcanza porque Zod ya rechazó el payload.
    estado: z.enum(['pendiente_pago', 'pendiente', 'confirmado', 'cancelado']).optional(),
    // El frontend manda null explícito cuando el textarea de notas queda
    // vacío (ver edicion-inscripcion.ts) — sin .nullable() Zod lo rechaza.
    notas: z.string().optional().nullable(),
    // Reembolso al cancelar (solo tiene efecto si la inscripción queda cancelada)
    reembolsado: z.boolean().optional(),
    monto_reembolsado: z.number().min(0, 'El monto no puede ser negativo').optional(),
    // Bye / ausencia por ronda: {"3": "bye", "5": "ausente"}. null = sin marcas. Reemplaza el mapa completo.
    // Exclusión del torneo (el motivo es obligatorio al excluir). Reincorporar: excluido=false.
    excluido: z.boolean().optional(),
    motivo_exclusion: z.string().trim().max(255, 'El motivo admite hasta 255 caracteres').optional().nullable(),
    rondas_estado: z.record(z.string().regex(/^\d+$/, 'La ronda debe ser un número'), z.enum(['bye', 'ausente'])).nullable().optional(),
});

export const confirmarPagoSchema = z.object({
    monto_pagado: z.number().min(0, 'El monto no puede ser negativo'),
    notas: z.string().optional().nullable(),
});

export type ActualizarInscripcionDto = z.infer<typeof actualizarInscripcionSchema>;
export type ConfirmarPagoDto = z.infer<typeof confirmarPagoSchema>;