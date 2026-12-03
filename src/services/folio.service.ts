import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { slugify } from '../utils/slug';

// Folio de comprobante de inscripción: CMAA-T-PATR26-7K3F9Q (torneo) / CMAA-L-PRIM26-M4XW2H (liga).
// El final es un código ALEATORIO: el folio es público (va en la URL del QR) y no debe revelar ids,
// cuántos inscritos hay ni permitir adivinar otros folios. El orden de inscripción se sigue guardando
// en numero_inscripcion (contador atómico por evento), solo para uso interno.
// Los folios emitidos antes terminan en el número (…-0042) y siguen siendo válidos.

const PALABRAS_GENERICAS = new Set(['torneo', 'liga', 'de', 'del', 'la', 'el', 'los', 'las', 'y']);
const PREFIJO_FOLIO = 'CMAA';

export interface FolioAsignado {
    numero_inscripcion: number;
    folio: string;
}

/**
 * Abrevia el slug de un evento: quita palabras genéricas, toma las 4 primeras letras
 * de la primera palabra restante y le suma los 2 últimos dígitos del año si el slug
 * trae uno. `torneo-patrio-2026` → `PATR26`. Sin slug usa el nombre; sin nada, `EVT`.
 */
export const abreviarSlug = (slug: string | null | undefined, nombre?: string | null): string => {
    const base = slug?.trim() || (nombre ? slugify(nombre) : '');
    const tokens = base.split('-').filter(Boolean);

    const anio = tokens.find(t => /^(19|20)\d{2}$/.test(t));
    const palabra = tokens.find(t => !PALABRAS_GENERICAS.has(t) && !/^\d+$/.test(t));

    const letras = (palabra ?? 'evt').replace(/[^a-z0-9]/g, '').slice(0, 4).toUpperCase();
    return `${letras}${anio ? anio.slice(2) : ''}`;
};

// Sin 0/O ni 1/I/L: el folio a veces se escribe a mano en /verificar.
const ALFABETO_CODIGO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LARGO_CODIGO = 6;

const codigoAleatorio = (): string =>
    Array.from({ length: LARGO_CODIGO }, () => ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)]).join('');

export const construirFolio = (tipo: 'T' | 'L', abreviatura: string): string =>
    `${PREFIJO_FOLIO}-${tipo}-${abreviatura}-${codigoAleatorio()}`;

/** Folio que todavía no existe. La coincidencia es rarísima; la columna además es única. */
const folioLibre = async (tx: Prisma.TransactionClient, tipo: 'T' | 'L', abreviatura: string): Promise<string> => {
    for (let intento = 0; intento < 5; intento++) {
        const folio = construirFolio(tipo, abreviatura);
        const existente = tipo === 'T'
            ? await tx.inscripcion.findUnique({ where: { folio }, select: { folio: true } })
            : await tx.jugadorLiga.findUnique({ where: { folio }, select: { folio: true } });
        if (!existente) return folio;
    }
    throw new Error('No se pudo generar un folio libre');
};

/** Reserva el siguiente número de inscripción del torneo y arma su folio. Debe llamarse dentro de la transacción que crea la inscripción. */
export const asignarFolioTorneo = async (
    tx: Prisma.TransactionClient,
    idTorneo: number
): Promise<FolioAsignado> => {
    const torneo = await tx.torneo.update({
        where: { idTorneo },
        data: { consecutivo_inscripciones: { increment: 1 } },
        select: { consecutivo_inscripciones: true, slug: true, nombre: true },
    });
    const numero = torneo.consecutivo_inscripciones;
    return {
        numero_inscripcion: numero,
        folio: await folioLibre(tx, 'T', abreviarSlug(torneo.slug, torneo.nombre)),
    };
};

/** Igual que asignarFolioTorneo, para ligas. */
export const asignarFolioLiga = async (
    tx: Prisma.TransactionClient,
    idLiga: number
): Promise<FolioAsignado> => {
    const liga = await tx.infoLiga.update({
        where: { idLiga },
        data: { consecutivo_inscripciones: { increment: 1 } },
        select: { consecutivo_inscripciones: true, slug: true, nombre: true },
    });
    const numero = liga.consecutivo_inscripciones;
    return {
        numero_inscripcion: numero,
        folio: await folioLibre(tx, 'L', abreviarSlug(liga.slug, liga.nombre)),
    };
};
