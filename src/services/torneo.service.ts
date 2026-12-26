import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { NotFoundError, ConflictError, ForbiddenError } from '../middleware/error.middleware';
import { generarSlugUnico } from '../utils/slug';
import { cierreAFecha, inscripcionesCerradas, obtenerZonaSistema } from '../utils/fecha.utils';
import { DateTime } from 'luxon';
import { borrarSiNadieLaUsa } from './torneo-logo.service';
import {
    CrearTorneoDto,
    ActualizarTorneoDto,
    AnunciarTorneoDto,
    CambiarEstadoDto,
    FiltrosTorneoDto,
    AsignarCategoriaDto,
    ActualizarCategoriaDto,
    AsignarPatrocinadorDto,
    AsignarAdminDto,
} from '../validations/torneo.validation';
import { PaginatedResult } from '../types';

// ── Includes reutilizables ───────────────────────────────────

const INCLUDE_BASE = {
    sistema_pago:      {
        select: {
            idSistemaPago: true,
            nombreCuenta:  true,
            banco:         true,
            numeroCuenta:  true,
            clabe:         true,
            telefono:      true,
        },
    },
    // Patrocinadores activos (landing y listados públicos): solo se expone `contacto` para mostrar su teléfono (decisión del usuario, 2026-11-20)
    patrocinadores: {
        where:   { patrocinador: { activo: true } },
        orderBy: [{ orden: 'asc' as const }, { idTorneoPatrocinador: 'asc' as const }],
        select: {
            nivel:  true,
            orden:  true,
            patrocinador: {
                select: { idPatrocinador: true, nombre: true, logo_url: true, sitio_web: true, contacto: true },
            },
        },
    },
    torneo_categorias: {
        where:  { activo: true },
        select: {
            idTorneoCat:          true,
            idCategoria:          true,
            rondas:               true,
            ritmo_juego:          true,
            sistema_competencia:  true,
            calendario:           true,
            desempates:           true,
            premios:              true,
            cupo_maximo:          true,
            bye_hasta_ronda:      true,
            bye_primera_ronda:    true,
            cierre_inscripciones: true,
            categoria: { select: { idCategoria: true, nombre: true, costo: true } },
        },
    },
} satisfies Prisma.TorneoInclude;

const INCLUDE_DETALLE = {
    ...INCLUDE_BASE,
    // 'patrocinadores' en el modelo Torneo se llama 'patrocinadores'
    // (campo definido en schema como: patrocinadores TorneoPatrocinador[])
    patrocinadores: {
        orderBy: { orden: 'asc' as const },
        select: {
            nivel:  true,
            orden:  true,
            patrocinador: {
                select: {
                    idPatrocinador: true,
                    nombre:         true,
                    logo_url:       true,
                    sitio_web:      true,
                    descripcion:    true,
                    contacto:       true,
                },
            },
        },
    },
    admins_asignados: {
        where:  { activo: true },
        select: {
            idUsuarioTorneo: true,
            notas:           true,
            usuario: { select: { idUsuario: true, telefono: true, rol: true } },
        },
    },
} satisfies Prisma.TorneoInclude;

// ── CRUD ─────────────────────────────────────────────────────

// Un torneo publicado/en_curso cuya fecha ya pasó debe reflejarse como
// finalizado — no existe un cron aparte, así que se corrige de forma
// perezosa antes de cada consulta que pueda mostrar el estado al usuario.
const autoFinalizarVencidos = async (): Promise<void> => {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    await prisma.torneo.updateMany({
        where: {
            estado: { in: ['publicado', 'en_curso'] },
            fecha:  { lt: hoy },
        },
        data: { estado: 'finalizado', fecha_actualizacion: new Date() },
    });
};

/**
 * ¿Ya llegó la hora de inicio del torneo? Se decide con su fecha + hora de inicio en la zona horaria de
 * Configuración general (no la del navegador ni la del servidor). Sin hora de inicio cuenta desde las 00:00.
 */
const torneoIniciado = (torneo: { fecha: Date; hora_inicio: string | null }, zona: string): boolean => {
    const dia = DateTime.fromJSDate(torneo.fecha, { zone: 'UTC' });
    const [h, m] = (torneo.hora_inicio ?? '00:00:00').split(':').map(Number);
    const inicio = DateTime.fromObject(
        { year: dia.year, month: dia.month, day: dia.day, hour: h || 0, minute: m || 0 },
        { zone: zona }
    );
    return DateTime.now() >= inicio;
};

export const listarTorneos = async (
    filtros: FiltrosTorneoDto & { fechaDesde?: Date; estadoIn?: string[] },
    usuario?: { idUsuario: number; rol: string }
): Promise<PaginatedResult<unknown>> => {
    await autoFinalizarVencidos();

    const { pagina, limite, activo, estado, estadoIn, es_actual, soloConCategorias, fechaDesde } = filtros;
    const skip = (pagina - 1) * limite;

    const where: Prisma.TorneoWhereInput = {
        ...(activo    !== undefined && { activo }),
        ...(estado                  && { estado }),
        ...(estadoIn                && { estado: { in: estadoIn as any } }),
        ...(es_actual !== undefined && { es_actual }),
        ...(soloConCategorias       && { torneo_categorias: { some: { activo: true } } }),
        ...(fechaDesde              && { fecha: { gte: fechaDesde } }),
        // adminTorneo solo ve los torneos que un adminGral le asignó
        ...(usuario?.rol === 'adminTorneo' && {
            admins_asignados: { some: { idUsuario: usuario.idUsuario, activo: true } },
        }),
    };

    const [total, items] = await Promise.all([
        prisma.torneo.count({ where }),
        prisma.torneo.findMany({
            where,
            skip,
            take:    limite,
            orderBy: [{ es_actual: 'desc' }, { fecha: 'desc' }],
            include: INCLUDE_BASE,
        }),
    ]);

    const zona = await obtenerZonaSistema();
    const conInicio = items.map((torneo) => ({ ...torneo, iniciado: torneoIniciado(torneo, zona) }));

    return { items: conInicio, total, pagina, limite, totalPaginas: Math.ceil(total / limite) };
};

// Anexa info de cupo (inscritos/cupoDisponible/llena) a torneos para
// superficies públicas — la landing solo mostraba "Cerrado" por fecha,
// nunca por cupo alcanzado, porque estos listados no traían ningún dato de
// inscritos (a diferencia de listarCategoriasPublicas, que sí lo calcula
// por categoría desde hace tiempo).
export const anexarInfoCupoPublico = async (torneos: any[]): Promise<any[]> => {
    return Promise.all(torneos.map(async (torneo) => {
        const cerrada = await inscripcionesCerradas(torneo.cierre_inscripciones);
        if (!torneo.cupo_maximo) {
            return { ...torneo, inscritos: 0, cupoDisponible: null, llena: false, cerrada };
        }
        const inscritos = await prisma.inscripcion.count({
            where: { idTorneo: torneo.idTorneo, estado: { not: 'cancelado' } },
        });
        return {
            ...torneo,
            inscritos,
            cupoDisponible: Math.max(torneo.cupo_maximo - inscritos, 0),
            llena: inscritos >= torneo.cupo_maximo,
            cerrada,
        };
    }));
};

export const obtenerTorneoPorId = async (idTorneo: number) => {
    await autoFinalizarVencidos();
    const torneo = await prisma.torneo.findUnique({
        where:   { idTorneo },
        include: INCLUDE_DETALLE,
    });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');
    return { ...torneo, iniciado: torneoIniciado(torneo, await obtenerZonaSistema()) };
};

export const obtenerTorneoPorSlug = async (slug: string) => {
    await autoFinalizarVencidos();
    const torneo = await prisma.torneo.findUnique({
        where:   { slug },
        include: INCLUDE_DETALLE,
    });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');
    return { ...torneo, iniciado: torneoIniciado(torneo, await obtenerZonaSistema()) };
};

// crearTorneo recibe solo datos — el controller ya no pasa idUsuario
export const crearTorneo = async (datos: CrearTorneoDto) => {
    const slug = await generarSlugUnico(
        datos.nombre || datos.lugar,
        async (s) => (await prisma.torneo.count({ where: { slug: s } })) > 0
    );

    return prisma.torneo.create({
        data: {
            nombre:               datos.nombre,
            slug,
            lugar:                datos.lugar,
            direccion:            datos.direccion,
            url_maps:             datos.url_maps,
            fecha:                new Date(`${datos.fecha}T00:00:00`),
            hora_inicio:          datos.hora_inicio ? (datos.hora_inicio.length === 5 ? `${datos.hora_inicio}:00` : datos.hora_inicio) : null,
            hora_fin:             datos.hora_fin ? (datos.hora_fin.length === 5 ? `${datos.hora_fin}:00` : datos.hora_fin) : null,
            rondas:               datos.rondas,
            puntos_bye:           datos.puntos_bye,
            puntos_descanso:      datos.puntos_descanso,
            tipo_rating:          datos.tipo_rating,
            cupo_maximo:          datos.cupo_maximo ?? null,
            notas:                datos.notas,
            notas_importantes:    datos.notas_importantes || null,
            cierre_inscripciones: datos.cierre_inscripciones
                ? cierreAFecha(datos.cierre_inscripciones)
                : undefined,
            idSistemaPago:        datos.idSistemaPago,
            // Un torneo nace en borrador — nunca puede ser "torneo actual"
            // hasta que se publique (toggleEsActual ya exige ese estado).
            es_actual:            false,
            estado:               'borrador',
            activo:               true,
            fecha_creacion:       new Date(),
            fecha_actualizacion:  new Date(),
        },
        include: INCLUDE_DETALLE,
    });
};

/**
 * Torneo "anunciado": confirmado solo con nombre y fecha. `lugar` y `direccion` son NOT NULL en la tabla,
 * así que quedan vacíos hasta que se completen (se exigen para publicar).
 */
export const anunciarTorneo = async (datos: AnunciarTorneoDto) => {
    const slug = await generarSlugUnico(
        datos.nombre,
        async (s) => (await prisma.torneo.count({ where: { slug: s } })) > 0
    );

    return prisma.torneo.create({
        data: {
            nombre:              datos.nombre,
            slug,
            lugar:               '',
            direccion:           '',
            fecha:               new Date(`${datos.fecha}T00:00:00`),
            estado:              'anunciado',
            es_actual:           false,
            activo:              true,
            fecha_creacion:      new Date(),
            fecha_actualizacion: new Date(),
        },
        include: INCLUDE_DETALLE,
    });
};

/** Anuncios visibles en la landing: solo nombre y fecha, sin ids ni datos internos. */
export const listarAnunciadosPublicos = async () => {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    return prisma.torneo.findMany({
        where:   { estado: 'anunciado', activo: true, fecha: { gte: hoy } },
        orderBy: { fecha: 'asc' },
        take:    10,
        select:  { nombre: true, fecha: true },
    });
};

export const actualizarTorneo = async (
    idTorneo: number,
    datos: ActualizarTorneoDto
) => {
    const actual = await _verificarExiste(idTorneo);

    // El slug solo se regenera si el nombre realmente cambió — evita romper
    // enlaces ya compartidos por una edición que no toca el nombre.
    const nombreCambio = datos.nombre !== undefined && datos.nombre !== actual.nombre;
    const slug = nombreCambio
        ? await generarSlugUnico(
            datos.nombre || actual.slug || 'torneo',
            async (s) => (await prisma.torneo.count({ where: { slug: s } })) > 0,
            actual.slug ?? undefined
        )
        : undefined;

    return prisma.torneo.update({
        where: { idTorneo },
        data:  {
            ...(datos.nombre    !== undefined && { nombre:    datos.nombre }),
            ...(slug !== undefined && { slug }),
            ...(datos.lugar     !== undefined && { lugar:     datos.lugar }),
            ...(datos.direccion !== undefined && { direccion: datos.direccion }),
            ...(datos.url_maps  !== undefined && { url_maps:  datos.url_maps }),
            ...(datos.fecha     !== undefined && { fecha: new Date(`${datos.fecha}T00:00:00`) }),
            ...(datos.hora_inicio !== undefined && { hora_inicio: datos.hora_inicio.length === 5 ? `${datos.hora_inicio}:00` : datos.hora_inicio }),
            ...(datos.hora_fin !== undefined && { hora_fin: datos.hora_fin.length === 5 ? `${datos.hora_fin}:00` : datos.hora_fin }),
            ...(datos.rondas       !== undefined && { rondas:       datos.rondas }),
            ...(datos.puntos_bye   !== undefined && { puntos_bye:   datos.puntos_bye }),
            ...(datos.puntos_descanso   !== undefined && { puntos_descanso:   datos.puntos_descanso }),
            ...(datos.tipo_rating  !== undefined && { tipo_rating:  datos.tipo_rating }),
            ...(datos.cupo_maximo  !== undefined && { cupo_maximo:  datos.cupo_maximo }),
            ...(datos.notas        !== undefined && { notas:        datos.notas }),
            ...(datos.notas_importantes !== undefined && { notas_importantes: datos.notas_importantes || null }),
            ...(datos.cierre_inscripciones !== undefined && {
                cierre_inscripciones: cierreAFecha(datos.cierre_inscripciones),
            }),
            ...(datos.idSistemaPago !== undefined && {
                sistema_pago: datos.idSistemaPago === null
                    ? { disconnect: true }
                    : { connect: { idSistemaPago: datos.idSistemaPago } },
            }),
            ...(datos.es_actual !== undefined && { es_actual: datos.es_actual }),
            fecha_actualizacion: new Date(),
        },
        include: INCLUDE_DETALLE,
    });
};

export const eliminarTorneo = async (idTorneo: number) => {
    const torneo = await _verificarExiste(idTorneo);
    if (torneo.estado !== 'borrador' && torneo.estado !== 'anunciado')
        throw new ForbiddenError('Solo se pueden eliminar torneos anunciados o en borrador');
    await prisma.torneo.delete({ where: { idTorneo } });
    if (torneo.logo_public_id) await borrarSiNadieLaUsa(torneo.logo_public_id);
    return { eliminado: true };
};

// ── Estado ───────────────────────────────────────────────────

const TRANSICIONES: Record<string, string[]> = {
    anunciado:  ['publicado', 'cancelado'],
    borrador:   ['publicado', 'cancelado'],
    publicado:  ['en_curso',  'cancelado'],
    en_curso:   ['finalizado','cancelado'],
    finalizado: [],
    cancelado:  [],
};

export const cambiarEstado = async (idTorneo: number, datos: CambiarEstadoDto) => {
    const torneo     = await _verificarExiste(idTorneo);
    const permitidos = TRANSICIONES[torneo.estado] ?? [];

    if (!permitidos.includes(datos.estado)) {
        throw new ForbiddenError(
            `No se puede pasar de '${torneo.estado}' a '${datos.estado}'. ` +
            `Transiciones válidas: [${permitidos.join(', ') || 'ninguna'}]`
        );
    }

    // Un anuncio nace sin lugar ni categorías: no puede publicarse hasta completarlos.
    if (torneo.estado === 'anunciado' && datos.estado === 'publicado') {
        const categorias = await prisma.torneoCategoria.count({ where: { idTorneo, activo: true } });
        if (!torneo.lugar || !torneo.direccion || categorias === 0)
            throw new ConflictError('Completa lugar, dirección y al menos una categoría antes de publicar');
    }

    return prisma.torneo.update({
        where: { idTorneo },
        data:  {
            estado:              datos.estado,
            ...(datos.notas && { notas: datos.notas }),
            fecha_actualizacion: new Date(),
        },
        include: INCLUDE_BASE,
    });
};

export const toggleActivo = async (idTorneo: number, activo: boolean) => {
    await _verificarExiste(idTorneo);
    return prisma.torneo.update({
        where:  { idTorneo },
        data:   { activo, fecha_actualizacion: new Date() },
        select: { idTorneo: true, activo: true, es_actual: true },
    });
};

const ESTADOS_PUBLICABLES = ['publicado', 'en_curso', 'finalizado'];

export const toggleEsActual = async (idTorneo: number, es_actual: boolean) => {
    const torneo = await _verificarExiste(idTorneo);
    if (es_actual && !torneo.activo)
        throw new ForbiddenError('Un torneo debe estar activo para ser marcado como actual');
    if (es_actual && !ESTADOS_PUBLICABLES.includes(torneo.estado))
        throw new ForbiddenError('El torneo debe estar publicado para marcarse como actual');

    return prisma.torneo.update({
        where:  { idTorneo },
        data:   { es_actual, fecha_actualizacion: new Date() },
        select: { idTorneo: true, activo: true, es_actual: true },
    });
};

// ── Categorías ───────────────────────────────────────────────

export const obtenerCategoriasTorneo = async (idTorneo: number) => {
    const torneo = await prisma.torneo.findUnique({
        where:  { idTorneo },
        select: { idTorneo: true },
    });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');

    const asignaciones = await prisma.torneoCategoria.findMany({
        where: { idTorneo, activo: true },
        include: {
            categoria: { select: { idCategoria: true, nombre: true, costo: true, edadMinima: true, edadMaxima: true, anioNacimientoDesde: true, anioNacimientoHasta: true, tipo_validacion_edad: true } },
        },
        orderBy: { idCategoria: 'asc' },
    });

    // Shape esperado por el frontend (TorneoService.getCategoriasByTorneo):
    // { idCategoria, nombre, costo, torneo_categoria: {...} }
    return asignaciones.map(a => ({
        idCategoria: a.categoria.idCategoria,
        nombre:      a.categoria.nombre,
        costo:       a.categoria.costo,
        edadMinima:  a.categoria.edadMinima,
        edadMaxima:  a.categoria.edadMaxima,
        anioNacimientoDesde: a.categoria.anioNacimientoDesde,
        anioNacimientoHasta: a.categoria.anioNacimientoHasta,
        tipo_validacion_edad: a.categoria.tipo_validacion_edad,
        torneo_categoria: {
            idTorneoCat:          a.idTorneoCat,
            rondas:               a.rondas,
            ritmo_juego:          a.ritmo_juego,
            sistema_competencia:  a.sistema_competencia,
            premios:              a.premios,
            desempates:           a.desempates,
            calendario:           a.calendario,
            activo:               a.activo,
            cierre_inscripciones: a.cierre_inscripciones,
        },
    }));
};

export const asignarCategoria = async (
    idTorneo: number,
    datos: AsignarCategoriaDto
) => {
    const [torneo, categoria] = await Promise.all([
        prisma.torneo.findUnique({
            where:  { idTorneo },
            select: { idTorneo: true },
        }),
        prisma.categoria.findUnique({
            where:  { idCategoria: datos.idCategoria },
            select: { idCategoria: true, nombre: true },
        }),
    ]);
    if (!torneo)    throw new NotFoundError('Torneo no encontrado');
    if (!categoria) throw new NotFoundError('Categoría no encontrada');

    // El modelo se llama 'torneoCategoria' en el cliente Prisma
    return prisma.torneoCategoria.upsert({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria: datos.idCategoria } },
        create: {
            idTorneo,
            idCategoria:         datos.idCategoria,
            rondas:              datos.rondas ?? 5,
            ritmo_juego:         datos.ritmo_juego,
            sistema_competencia: datos.sistema_competencia,
            premios:             (datos.premios    ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            desempates:          (datos.desempates ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            calendario:          (datos.calendario ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            activo:              true,
        },
        update: {
            rondas:              datos.rondas,
            ritmo_juego:         datos.ritmo_juego,
            sistema_competencia: datos.sistema_competencia,
            premios:             (datos.premios    ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            desempates:          (datos.desempates ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            calendario:          (datos.calendario ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            activo:              true,
        },
        include: {
            categoria: { select: { idCategoria: true, nombre: true, costo: true } },
        },
    });
};

export const actualizarCategoriaTorneo = async (
    idTorneo: number,
    idCategoria: number,
    datos: ActualizarCategoriaDto
) => {
    const tc = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
    });
    if (!tc) throw new NotFoundError('La categoría no está asignada a este torneo');

    return prisma.torneoCategoria.update({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
        data:  {
            ...(datos.rondas              !== undefined && { rondas:              datos.rondas }),
            ...(datos.ritmo_juego         !== undefined && { ritmo_juego:         datos.ritmo_juego }),
            ...(datos.sistema_competencia !== undefined && { sistema_competencia: datos.sistema_competencia }),
            ...(datos.premios    !== undefined && { premios:    datos.premios    as Prisma.InputJsonValue }),
            ...(datos.desempates !== undefined && { desempates: datos.desempates as Prisma.InputJsonValue }),
            ...(datos.calendario !== undefined && { calendario: datos.calendario as Prisma.InputJsonValue }),
        },
        include: {
            categoria: { select: { idCategoria: true, nombre: true } },
        },
    });
};

export const desasignarCategoria = async (idTorneo: number, idCategoria: number) => {
    const tc = await prisma.torneoCategoria.findUnique({
        where: { idTorneo_idCategoria: { idTorneo, idCategoria } },
    });
    if (!tc) throw new NotFoundError('La categoría no está asignada a este torneo');

    return prisma.torneoCategoria.update({
        where:  { idTorneo_idCategoria: { idTorneo, idCategoria } },
        data:   { activo: false },
        select: { idTorneoCat: true, activo: true },
    });
};

// ── Patrocinadores ───────────────────────────────────────────

export const listarPatrocinadoresTorneo = async (idTorneo: number) => {
    await _verificarExiste(idTorneo);
    // Modelo: torneoPatrocinador
    return prisma.torneoPatrocinador.findMany({
        where:   { idTorneo },
        orderBy: { orden: 'asc' },
        select: {
            nivel:  true,
            orden:  true,
            patrocinador: {
                select: {
                    idPatrocinador: true,
                    nombre:         true,
                    logo_url:       true,
                    sitio_web:      true,
                    descripcion:    true,
                    contacto:       true,
                },
            },
        },
    });
};

export const asignarPatrocinador = async (
    idTorneo: number,
    datos: AsignarPatrocinadorDto
) => {
    const [torneo, patrocinador] = await Promise.all([
        prisma.torneo.findUnique({
            where:  { idTorneo },
            select: { idTorneo: true },
        }),
        // Modelo: patrocinador
        prisma.patrocinador.findUnique({
            where:  { idPatrocinador: datos.idPatrocinador },
            select: { idPatrocinador: true, nombre: true },
        }),
    ]);
    if (!torneo)       throw new NotFoundError('Torneo no encontrado');
    if (!patrocinador) throw new NotFoundError('Patrocinador no encontrado');

    return prisma.torneoPatrocinador.upsert({
        where: {
            idTorneo_idPatrocinador: { idTorneo, idPatrocinador: datos.idPatrocinador },
        },
        create: {
            idTorneo,
            idPatrocinador: datos.idPatrocinador,
            nivel:          datos.nivel,
            orden:          datos.orden,
        },
        update: {
            nivel:  datos.nivel,
            orden:  datos.orden,
        },
        select: {
            nivel:  true,
            orden:  true,
            patrocinador: { select: { idPatrocinador: true, nombre: true } },
        },
    });
};

export const removerPatrocinador = async (idTorneo: number, idPatrocinador: number) => {
    const tp = await prisma.torneoPatrocinador.findUnique({
        where: { idTorneo_idPatrocinador: { idTorneo, idPatrocinador } },
    });
    if (!tp) throw new NotFoundError('El patrocinador no está asignado a este torneo');

    await prisma.torneoPatrocinador.delete({
        where: { idTorneo_idPatrocinador: { idTorneo, idPatrocinador } },
    });
    return { eliminado: true };
};

// ── Admins ───────────────────────────────────────────────────

export const asignarAdmin = async (idTorneo: number, datos: AsignarAdminDto) => {
    const [torneo, usuario] = await Promise.all([
        prisma.torneo.findUnique({
            where:  { idTorneo },
            select: { idTorneo: true },
        }),
        prisma.usuario.findUnique({
            where:  { idUsuario: datos.idUsuario },
            select: { idUsuario: true, rol: true, activo: true },
        }),
    ]);
    if (!torneo)   throw new NotFoundError('Torneo no encontrado');
    if (!usuario)  throw new NotFoundError('Usuario no encontrado');
    if (!usuario.activo) throw new ForbiddenError('El usuario está inactivo');
    if (usuario.rol !== 'adminTorneo')
        throw new ForbiddenError('Solo se pueden asignar usuarios con rol adminTorneo');

    // Modelo: usuarioTorneo
    // Nota: a diferencia de removerAdmin (que sí invalida la sesión de
    // inmediato, porque reduce acceso), asignar un torneo NUEVO no se
    // invalida en caliente — el frontend lo detecta vía polling
    // (SessionMonitorService) y le avisa con un modal amigable, sin
    // expulsarlo abruptamente a mitad de lo que esté haciendo.
    return prisma.usuarioTorneo.upsert({
        where: { idUsuario_idTorneo: { idUsuario: datos.idUsuario, idTorneo } },
        create: { idUsuario: datos.idUsuario, idTorneo, notas: datos.notas, activo: true },
        update: { notas: datos.notas, activo: true },
        include: {
            usuario: { select: { idUsuario: true, telefono: true, rol: true } },
        },
    });
};

export const removerAdmin = async (idTorneo: number, idUsuario: number) => {
    const ut = await prisma.usuarioTorneo.findUnique({
        where: { idUsuario_idTorneo: { idUsuario, idTorneo } },
    });
    if (!ut) throw new NotFoundError('El usuario no está asignado a este torneo');

    const resultado = await prisma.usuarioTorneo.update({
        where:  { idUsuario_idTorneo: { idUsuario, idTorneo } },
        data:   { activo: false },
        select: { idUsuarioTorneo: true, activo: true },
    });

    await prisma.sesionActiva.updateMany({
        where: { idUsuario, activa: 1 },
        data:  { activa: 0 },
    });

    return resultado;
};

// ── Helper privado ───────────────────────────────────────────

const _verificarExiste = async (idTorneo: number) => {
    const t = await prisma.torneo.findUnique({
        where:  { idTorneo },
        select: { idTorneo: true, estado: true, activo: true, es_actual: true, nombre: true, slug: true, lugar: true, direccion: true, logo_public_id: true },
    });
    if (!t) throw new NotFoundError('Torneo no encontrado');
    return t;
};