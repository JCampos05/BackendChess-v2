import { NextFunction, Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../types';
import { ValidationError } from '../middleware/error.middleware';
import * as service from '../services/torneo-logo.service';
import { FORMATOS_IMAGEN } from '../utils/cloudinary';

const idSchema = z.coerce.number().int().positive();
const guardarSchema = z.object({
    publicId: z.string().min(1).max(255),
    version: z.number().int().positive(),
    signature: z.string().min(1).max(128),
    formato: z.enum(FORMATOS_IMAGEN),
});

const enlaceSchema = z.object({ url: z.string().trim().url().max(400) });

const leer = <T>(schema: z.ZodType<T>, valor: unknown): T => {
    const resultado = schema.safeParse(valor);
    if (!resultado.success) throw new ValidationError('Datos de la imagen inválidos');
    return resultado.data;
};

const responder = (accion: (req: AuthRequest) => Promise<unknown>) =>
    async (req: AuthRequest, res: Response, next: NextFunction) => {
        try {
            res.json({ ok: true, data: await accion(req) });
        } catch (err) { next(err); }
    };

export const listar = responder(() => service.listar());
export const prepararSubida = responder((req) => service.prepararSubida(leer(idSchema, req.params.id)));
export const guardar = responder((req) => service.guardar(leer(idSchema, req.params.id), leer(guardarSchema, req.body)));
export const guardarEnlace = responder((req) => service.guardarEnlace(leer(idSchema, req.params.id), leer(enlaceSchema, req.body).url));
export const quitar = responder((req) => service.quitar(leer(idSchema, req.params.id)));
