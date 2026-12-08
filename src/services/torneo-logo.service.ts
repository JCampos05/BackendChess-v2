import crypto from 'crypto';
import prisma from '../config/database';
import { NotFoundError, ValidationError } from '../middleware/error.middleware';
import { borrarImagen, firmaDeSubida, FormatoImagen, respuestaAutentica, urlDeEntrega, urlDesdeEnlace } from '../utils/cloudinary';

/** Logo de torneo (imagen en Cloudinary) que se muestra en la tarjeta del torneo de la landing. */

const CARPETA = 'cmaa/torneos';
const prefijo = (idTorneo: number) => `${CARPETA}/t${idTorneo}-`;

const SELECT_LOGO = { idTorneo: true, nombre: true, lugar: true, fecha: true, estado: true, logo_url: true } as const;

const buscar = async (idTorneo: number) => {
    const torneo = await prisma.torneo.findUnique({ where: { idTorneo }, select: { idTorneo: true, logo_public_id: true } });
    if (!torneo) throw new NotFoundError('Torneo no encontrado');
    return torneo;
};

/** Borra de Cloudinary una imagen subida desde el panel, salvo que otro torneo la esté mostrando por enlace. */
export const borrarSiNadieLaUsa = async (publicId: string): Promise<void> => {
    const enUso = await prisma.torneo.count({ where: { logo_url: { contains: `/${publicId}.` } } });
    if (enUso === 0) await borrarImagen(publicId);
};

/** Torneos a los que se les puede administrar el logo, del más reciente al más antiguo. */
export const listar = () =>
    prisma.torneo.findMany({ where: { estado: { not: 'cancelado' } }, select: SELECT_LOGO, orderBy: { fecha: 'desc' } });

export const prepararSubida = async (idTorneo: number) => {
    await buscar(idTorneo);
    return firmaDeSubida(prefijo(idTorneo) + crypto.randomBytes(8).toString('hex'));
};

export const guardar = async (
    idTorneo: number,
    imagen: { publicId: string; version: number; signature: string; formato: FormatoImagen }
) => {
    const torneo = await buscar(idTorneo);
    // La URL la arma el servidor y solo para una imagen que Cloudinary confirma haber recibido para ESTE torneo
    if (!imagen.publicId.startsWith(prefijo(idTorneo)) || !respuestaAutentica(imagen.publicId, imagen.version, imagen.signature))
        throw new ValidationError('No se pudo verificar la imagen subida. Vuelve a intentarlo.');

    const actualizado = await prisma.torneo.update({
        where: { idTorneo },
        data: {
            logo_url: urlDeEntrega(imagen.publicId, imagen.version, imagen.formato),
            logo_public_id: imagen.publicId,
            fecha_actualizacion: new Date(),
        },
        select: SELECT_LOGO,
    });
    if (torneo.logo_public_id && torneo.logo_public_id !== imagen.publicId) await borrarSiNadieLaUsa(torneo.logo_public_id);
    return actualizado;
};

/** Usa una imagen que ya está en nuestra cuenta de Cloudinary (subida a mano): no se borra nunca desde aquí. */
export const guardarEnlace = async (idTorneo: number, enlace: string) => {
    const torneo = await buscar(idTorneo);
    const url = urlDesdeEnlace(enlace);
    if (!url) throw new ValidationError('El enlace debe ser de una imagen PNG, JPG o WEBP de la cuenta de Cloudinary del comité');

    // Si el enlace apunta a la misma imagen que ya se había subido, sigue siendo del panel
    const previa = torneo.logo_public_id;
    const esLaMisma = !!previa && url.includes(`/${previa}.`);
    const actualizado = await prisma.torneo.update({
        where: { idTorneo },
        data: { logo_url: url, logo_public_id: esLaMisma ? previa : null, fecha_actualizacion: new Date() },
        select: SELECT_LOGO,
    });
    if (previa && !esLaMisma) await borrarSiNadieLaUsa(previa);
    return actualizado;
};

export const quitar = async (idTorneo: number) => {
    const torneo = await buscar(idTorneo);
    const actualizado = await prisma.torneo.update({
        where: { idTorneo },
        data: { logo_url: null, logo_public_id: null, fecha_actualizacion: new Date() },
        select: SELECT_LOGO,
    });
    if (torneo.logo_public_id) await borrarSiNadieLaUsa(torneo.logo_public_id);
    return actualizado;
};
