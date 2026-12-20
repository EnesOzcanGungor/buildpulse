import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { BuildPulseStorage } from './db/storage.js';
import { maskIpAddress } from './security/crypto.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerTelemetryRoutes } from './routes/telemetry.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerAlertsAndIntegrationsRoutes } from './routes/alertsAndIntegrations.js';
import { registerDemoSimulatorRoutes } from './routes/demoSimulator.js';

export async function buildApp(options?: {
  storage?: BuildPulseStorage;
  logger?: boolean;
}): Promise<{ app: FastifyInstance; storage: BuildPulseStorage }> {
  const storage = options?.storage ?? new BuildPulseStorage();

  const app = Fastify({
    logger: options?.logger ?? false,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(rateLimit, {
    global: false,
  });

  // KVKK NFR-5.2.4: Gelen isteklerde IP son okteti maskelenmiş biçimde işlenir
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-BuildPulse-IP-Policy', `masked:${maskIpAddress(request.ip)}`);
  });

  // Sentry HMAC-SHA256 doğrulaması için ham gövde sakla
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    req.rawBodyBuffer = body as Buffer;
    try {
      const str = (body as Buffer).toString('utf8');
      done(null, str ? JSON.parse(str) : {});
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'buildpulse-api',
    version: '1.0.0',
    storage_mode: storage.mode,
    timestamp: new Date().toISOString(),
  }));

  registerAuthRoutes(app, storage);
  registerProjectRoutes(app, storage);
  registerTelemetryRoutes(app, storage);
  registerReportRoutes(app, storage);
  registerAlertsAndIntegrationsRoutes(app, storage);
  registerDemoSimulatorRoutes(app, storage);

  return { app, storage };
}
