import crypto from 'crypto';
import { AppError } from '../middleware/error.middleware';

/**
 * Cloudinary con subidas FIRMADAS, sin SDK: el navegador sube el archivo directo a Cloudinary usando una firma
 * que genera el backend (el API secret nunca sale del servidor).
 *
 * Variables de entorno: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.
 */

export const FORMATOS_IMAGEN = ['png', 'jpg', 'webp'] as const;
export type FormatoImagen = (typeof FORMATOS_IMAGEN)[number];

const sinConfigurar = () =>
    new AppError('El servicio de imágenes (Cloudinary) no está configurado en el servidor', 503, 'CLOUDINARY_SIN_CONFIGURAR');

const configuracion = () => {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloudName || !apiKey || !apiSecret)
        throw sinConfigurar();
    return { cloudName, apiKey, apiSecret };
};

/** Firma de Cloudinary: parámetros ordenados "a=1&b=2" + API secret, en SHA-1. */
const firmar = (params: Record<string, string | number>, apiSecret: string): string => {
    const texto = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    return crypto.createHash('sha1').update(texto + apiSecret).digest('hex');
};

/** Datos que el navegador necesita para subir UNA imagen con ese public_id (la firma caduca en 1 hora). */
export const firmaDeSubida = (publicId: string) => {
    const { cloudName, apiKey, apiSecret } = configuracion();
    const params = {
        allowed_formats: FORMATOS_IMAGEN.join(','),
        public_id: publicId,
        timestamp: Math.floor(Date.now() / 1000),
    };
    return {
        url: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        campos: { ...params, api_key: apiKey, signature: firmar(params, apiSecret) },
    };
};

/** Comprueba que la respuesta de subida que reporta el navegador la firmó realmente Cloudinary. */
export const respuestaAutentica = (publicId: string, version: number, signature: string): boolean => {
    const esperada = Buffer.from(firmar({ public_id: publicId, version }, configuracion().apiSecret));
    const recibida = Buffer.from(signature);
    return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
};

/** Máximo 300×300 y en el formato más ligero que soporte el navegador. */
const TRANSFORMACION = 'c_limit,h_300,w_300/f_auto,q_auto';

export const urlDeEntrega = (publicId: string, version: number, formato: FormatoImagen): string =>
    `https://res.cloudinary.com/${configuracion().cloudName}/image/upload/${TRANSFORMACION}/v${version}/${publicId}.${formato}`;

/**
 * Enlace de una imagen ya subida a mano: solo se admiten las de NUESTRA cuenta (basta CLOUDINARY_CLOUD_NAME).
 * Devuelve la URL de entrega normalizada, o null si el enlace no es válido.
 */
export const urlDesdeEnlace = (enlace: string): string | null => {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    if (!cloudName) throw sinConfigurar();

    const base = `https://res.cloudinary.com/${cloudName}/image/upload/`;
    const limpio = enlace.trim();
    if (!limpio.startsWith(base) || limpio.includes('..')) return null;

    // Cualquier transformación previa se descarta: se conserva desde la versión (v123/...)
    const imagen = limpio.slice(base.length).match(/(?:^|\/)(v\d+\/[\w\-./%]+\.(?:png|jpe?g|webp))$/i);
    return imagen ? `${base}${TRANSFORMACION}/${imagen[1]}` : null;
};

/** Borra una imagen. No interrumpe la operación principal si falla: solo quedaría un archivo huérfano. */
export const borrarImagen = async (publicId: string): Promise<void> => {
    try {
        const { cloudName, apiKey, apiSecret } = configuracion();
        const params = { invalidate: 'true', public_id: publicId, timestamp: Math.floor(Date.now() / 1000) };
        const cuerpo = new URLSearchParams({
            invalidate: params.invalidate,
            public_id: params.public_id,
            timestamp: String(params.timestamp),
            api_key: apiKey,
            signature: firmar(params, apiSecret),
        });
        const respuesta = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, { method: 'POST', body: cuerpo });
        if (!respuesta.ok) console.warn(`Cloudinary: no se pudo borrar ${publicId} (HTTP ${respuesta.status})`);
    } catch (error) {
        console.warn(`Cloudinary: no se pudo borrar ${publicId}:`, (error as Error).message);
    }
};
