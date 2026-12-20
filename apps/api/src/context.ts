import type { FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import type { BuildPulseStorage, GameProjectRow } from './db/storage.js';

export interface AuthPayload {
  sub: string;
  email: string;
  full_name: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthPayload;
    rawBodyBuffer?: Buffer;
  }
}

export function getJwtSecret(): string {
  return process.env.JWT_SECRET ?? 'buildpulse-dev-jwt-secret-bmt315-v1';
}

export function signAccessToken(payload: AuthPayload): string {
  return jwt.sign(payload, getJwtSecret(), { algorithm: 'HS256', expiresIn: '8h' });
}

export function requireAuth(request: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void): void {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    reply.code(401).send({
      error: 'Oturum açmanız gerekiyor. Geçerli bir Authorization Bearer belirteci bulunamadı.',
    });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as AuthPayload;
    request.authUser = {
      sub: decoded.sub,
      email: decoded.email,
      full_name: decoded.full_name,
    };
    done();
  } catch {
    reply.code(401).send({
      error: 'Oturum süreniz dolmuş veya erişim belirteci geçersiz. Lütfen yeniden giriş yapın.',
    });
  }
}

/**
 * NFR-5.2.1 (BOLA/IDOR Koruması): Kullanıcının yalnızca kendi projelerine erişebildiğini doğrular.
 */
export function ensureProjectOwnership(
  storage: BuildPulseStorage,
  projectId: string,
  userId: string,
  reply: FastifyReply,
): GameProjectRow | null {
  const project = storage.getProjectById(projectId);
  if (!project) {
    reply.code(404).send({ error: 'İstenen oyun projesi bulunamadı.' });
    return null;
  }
  if (project.owner_user_id !== userId) {
    reply.code(403).send({
      error: 'Bu projeye erişim yetkiniz bulunmuyor (Kiracı izolasyonu koruması).',
    });
    return null;
  }
  return project;
}
