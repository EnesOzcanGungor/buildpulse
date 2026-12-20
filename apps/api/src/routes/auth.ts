import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage } from '../db/storage.js';
import { hashPassword, verifyPassword, validatePasswordStrength } from '../security/crypto.js';
import { requireAuth, signAccessToken } from '../context.js';
import { DEMO_USER_EMAIL, DEMO_USER_PASSWORD } from '../seed/demoSeed.js';

export function registerAuthRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  // Yeni geliştirici kaydı ve KVKK açık rıza (FR-4.1.1, FR-4.1.2)
  app.post('/v1/auth/register', async (request, reply) => {
    const body = (request.body ?? {}) as {
      full_name?: string;
      email?: string;
      password?: string;
      kvkk_consent?: boolean;
    };

    const fullName = body.full_name?.trim() ?? '';
    const email = body.email?.trim().toLowerCase() ?? '';
    const password = body.password ?? '';

    if (fullName.length < 2 || fullName.length > 120) {
      return reply.code(400).send({ error: 'Ad soyad alanı 2 ile 120 karakter arasında olmalıdır.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply.code(400).send({ error: 'Geçerli bir e-posta adresi girilmelidir.' });
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      return reply.code(400).send({ error: pwErr });
    }
    if (body.kvkk_consent !== true) {
      return reply.code(400).send({
        error: 'Kayıt işlemini tamamlamak için 6698 Sayılı KVKK Aydınlatma Metni onaylanmalıdır.',
      });
    }

    if (storage.getUserByEmail(email)) {
      return reply.code(409).send({ error: 'Bu e-posta adresi ile kayıtlı bir geliştirici hesabı zaten mevcuttur.' });
    }

    const passwordHash = await hashPassword(password);
    const user = storage.createUser({ full_name: fullName, email, password_hash: passwordHash });
    const token = signAccessToken({ sub: user.id, email: user.email, full_name: user.full_name });

    return reply.code(201).send({
      token,
      expires_in_seconds: 28800,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        kvkk_consent_at: user.kvkk_consent_at,
      },
    });
  });

  // Giriş ve 5 hatalı deneme kilitleme (FR-4.1.3, FR-4.1.4)
  app.post('/v1/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { email?: string; password?: string };
    const email = body.email?.trim().toLowerCase() ?? '';
    const password = body.password ?? '';

    if (!email || !password) {
      return reply.code(401).send({ error: 'E-posta adresi veya parola hatalı.' });
    }

    const user = storage.getUserByEmail(email);
    if (!user) {
      return reply.code(401).send({ error: 'E-posta adresi veya parola hatalı.' });
    }

    if (user.locked_until) {
      const lockMs = Date.parse(user.locked_until);
      if (lockMs > Date.now()) {
        const remainingMin = Math.max(1, Math.ceil((lockMs - Date.now()) / 60_000));
        return reply.code(429).send({
          error: `Çok fazla başarısız giriş denemesi. Hesabınız güvenlik amacıyla kilitlendi; lütfen ${remainingMin} dakika sonra tekrar deneyin.`,
          retry_after_minutes: remainingMin,
        });
      }
      storage.resetFailedLogin(user.id);
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const state = storage.recordFailedLogin(user.id, 5, 15);
      if (state.lockedUntil) {
        return reply.code(429).send({
          error: '5 ardışık başarısız giriş denemesi nedeniyle hesabınız 15 dakika süreyle kilitlendi.',
          retry_after_minutes: 15,
        });
      }
      return reply.code(401).send({ error: 'E-posta adresi veya parola hatalı.' });
    }

    storage.resetFailedLogin(user.id);
    const token = signAccessToken({ sub: user.id, email: user.email, full_name: user.full_name });

    return reply.send({
      token,
      expires_in_seconds: 28800,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        kvkk_consent_at: user.kvkk_consent_at,
      },
    });
  });

  // Ders sunumu için tek tıkla demo stüdyo girişi
  app.post('/v1/auth/demo-login', async (_request, reply) => {
    const user = storage.getUserByEmail(DEMO_USER_EMAIL);
    if (!user) {
      return reply.code(404).send({
        error: `Demo hesabı henüz yüklenmemiş. Beklenen hesap: ${DEMO_USER_EMAIL}`,
      });
    }
    const token = signAccessToken({ sub: user.id, email: user.email, full_name: user.full_name });
    return reply.send({
      token,
      expires_in_seconds: 28800,
      demo_hint: { email: DEMO_USER_EMAIL, password: DEMO_USER_PASSWORD },
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        kvkk_consent_at: user.kvkk_consent_at,
      },
    });
  });

  app.get('/v1/workspace/me', { preHandler: requireAuth }, async (request, reply) => {
    const user = storage.getUserById(request.authUser!.sub);
    if (!user) return reply.code(401).send({ error: 'Kullanıcı hesabı bulunamadı.' });
    return reply.send({
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      kvkk_consent_at: user.kvkk_consent_at,
      created_at: user.created_at,
    });
  });

  // BR-5.4.2: Hesap ve ilişkili verilerin kalıcı silinmesi
  app.delete('/v1/workspace/account', { preHandler: requireAuth }, async (request, reply) => {
    storage.deleteUserAccount(request.authUser!.sub);
    return reply.send({
      status: 'deleted',
      message: 'Geliştirici hesabınız, şifreli dış servis anahtarlarınız ve ilişkili telemetri kayıtlarınız kalıcı olarak silindi.',
    });
  });
}
