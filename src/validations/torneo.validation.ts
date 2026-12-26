import { z } from 'zod';

const crearTorneoBase = z.object({
    nombre: z.string().max(255).optional(),
    lugar: z.string().min(1).max(255),
    direccion: z.string().min(1).max(255),
    url_maps: z.string().url().max(500).optional(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD'),
    // Nullable en BD — un torneo en borrador puede no tener horarios definidos aún.
    hora_inicio: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Formato HH:MM o HH:MM:SS').optional(),
    hora_fin: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Formato HH:MM o HH:MM:SS').optional(),
    rondas: z.number().int().min(1).max(20).default(5),
    // Puntos del bye solicitado y del descanso por número impar: 0, medio punto o 1
    puntos_bye: z.number().refine((v) => v === 0 || v === 0.5 || v === 1, 'Los puntos del bye pueden ser 0, 0.5 o 1').default(0.5),
    puntos_descanso: z.number().refine((v) => v === 0 || v === 0.5 || v === 1, 'Los puntos del descanso pueden ser 0, 0.5 o 1').default(1),
    // Hasta qué ronda se puede solicitar bye (0 = no se permite) y si se puede en la ronda 1
    bye_hasta_ronda: z.number().int().min(0).max(20).default(0),
    bye_primera_ronda: z.boolean().default(true),
    cupo_maximo: z.number().int().positive().optional().nullable(),
    notas: z.string().optional().nullable(),
    notas_importantes: z.string().trim().max(500, 'Las notas importantes admiten hasta 500 caracteres').optional().nullable(),
    // Acepta tanto datetime-local del navegador (sin segundos/offset) como ISO completo
    cierre_inscripciones: z.string().regex(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
        'Formato de fecha/hora inválido',
    ).optional(),
    idSistemaPago: z.number().int().positive().optional().nullable(),
    es_actual: z.boolean().default(true),
    // Qué rating usa el torneo. Para habilitar FIDE: agregar el valor aquí y en el enum TipoRating del schema.
    tipo_rating: z.enum(['sin_rating', 'estatal', 'nacional']).default('estatal'),
});

const reglaByeDentroDeRondas = (d: { rondas?: number; bye_hasta_ronda?: number }) =>
    d.rondas === undefined || d.bye_hasta_ronda === undefined || d.bye_hasta_ronda <= d.rondas;
const mensajeByeDentroDeRondas = { message: 'El bye solo puede solicitarse hasta la última ronda del torneo', path: ['bye_hasta_ronda'] };

export const crearTorneoSchema = crearTorneoBase.refine(reglaByeDentroDeRondas, mensajeByeDentroDeRondas);
export const actualizarTorneoSchema = crearTorneoBase.partial().refine(reglaByeDentroDeRondas, mensajeByeDentroDeRondas);

/** Anuncio de un torneo confirmado: solo se exige nombre y fecha. */
export const anunciarTorneoSchema = z.object({
    nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(255),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD'),
});

export const cambiarEstadoSchema = z.object({
    estado: z.enum(['borrador', 'publicado', 'en_curso', 'finalizado', 'cancelado']),
    notas: z.string().optional(),
});

export const filtrosTorneoSchema = z.object({
    pagina: z.coerce.number().int().min(1).default(1),
    limite: z.coerce.number().int().min(1).max(100).default(20),
    activo: z.coerce.boolean().optional(),
    estado: z.enum(['anunciado', 'borrador', 'publicado', 'en_curso', 'finalizado', 'cancelado']).optional(),
    es_actual: z.coerce.boolean().optional(),
    soloConCategorias: z.coerce.boolean().optional(),
});

export const asignarCategoriaSchema = z.object({
    idCategoria: z.number().int().positive(),
    rondas: z.number().int().min(1).optional(),
    ritmo_juego: z.string().max(50).optional(),
    sistema_competencia: z.string().max(100).optional(),
    premios: z.record(z.unknown()).optional(),
    desempates: z.array(z.string()).optional(),
    calendario: z.record(z.unknown()).optional(),
});

export const actualizarCategoriaSchema = asignarCategoriaSchema.omit({ idCategoria: true }).partial();

export const asignarPatrocinadorSchema = z.object({
    idPatrocinador: z.number().int().positive(),
    nivel: z.enum(['principal', 'oro', 'plata', 'bronce', 'general']).default('general'),
    orden: z.number().int().min(0).default(0),
});

export const asignarAdminSchema = z.object({
    idUsuario: z.number().int().positive(),
    notas: z.string().max(255).optional(),
});

export type CrearTorneoDto = z.infer<typeof crearTorneoSchema>;
export type ActualizarTorneoDto = z.infer<typeof actualizarTorneoSchema>;
export type AnunciarTorneoDto = z.infer<typeof anunciarTorneoSchema>;
export type CambiarEstadoDto = z.infer<typeof cambiarEstadoSchema>;
export type FiltrosTorneoDto = z.infer<typeof filtrosTorneoSchema>;
export type AsignarCategoriaDto = z.infer<typeof asignarCategoriaSchema>;
export type ActualizarCategoriaDto = z.infer<typeof actualizarCategoriaSchema>;
export type AsignarPatrocinadorDto = z.infer<typeof asignarPatrocinadorSchema>;
export type AsignarAdminDto = z.infer<typeof asignarAdminSchema>;