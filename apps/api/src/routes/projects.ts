import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage } from '../db/storage.js';
import { ensureProjectOwnership, requireAuth } from '../context.js';
import { generateIngestionKey } from '../security/crypto.js';
import {
  DEFAULT_HARDWARE_PROFILES,
  matchHardwareProfile,
  type ProfileTier,
} from '../analysis/hardwareMatcher.js';

function buildUnitySnippet(projectId: string, plainKey: string, apiBaseUrl: string): string {
  return `// BuildPulse Unity 6 LTS (6000.0+) Başlatma Kodu — UC-02 / FR-4.2.5
using UnityEngine;
using BuildPulse.Telemetry;

public class GameBootstrap : MonoBehaviour
{
    [SerializeField] private BuildPulseClient buildPulse;

    void Awake()
    {
        buildPulse.Configure(
            projectId: "${projectId}",
            ingestionKey: "${plainKey}",
            endpointUrl: "${apiBaseUrl}/v1/telemetry/batch",
            buildVersion: Application.version
        );
    }
}`;
}

export function registerProjectRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  // Projeleri listele (UC-02)
  app.get('/v1/workspace/projects', { preHandler: requireAuth }, async (request) => {
    const projects = storage.listProjectsByOwner(request.authUser!.sub);
    return {
      projects: projects.map((p) => {
        const stats = storage.getProjectTelemetryStats(p.id);
        const versions = storage.getProjectBuildVersions(p.id);
        const crashes = storage.listCrashCorrelations(p.id).length;
        return {
          id: p.id,
          name: p.name,
          engine_version: p.engine_version,
          target_platform: p.target_platform,
          ingestion_key_prefix: p.ingestion_key_prefix,
          ingestion_key_rotated_at: p.ingestion_key_rotated_at,
          created_at: p.created_at,
          build_versions: versions,
          stats: {
            total_rows: stats.total_rows,
            session_count: stats.session_count,
            scene_count: stats.scene_count,
            crash_count: crashes,
            tier_counts: stats.tier_counts,
          },
        };
      }),
    };
  });

  // Yeni proje oluştur + varsayılan 3 donanım profili + tek seferlik bp_live_ anahtarı (FR-4.2.1..4.2.5)
  app.post('/v1/workspace/projects', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as {
      name?: string;
      engine_version?: string;
      target_platform?: string;
    };
    const name = body.name?.trim() ?? '';
    const engineVersion = body.engine_version?.trim() || 'Unity 6 LTS (6000.0)';
    const targetPlatform = body.target_platform?.trim() || 'Windows/Linux PC';

    if (name.length < 3 || name.length > 100) {
      return reply.code(400).send({
        error: 'Proje adı 3 ila 100 karakter uzunluğunda olmalıdır.',
      });
    }

    const existing = storage
      .listProjectsByOwner(request.authUser!.sub)
      .find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      return reply.code(409).send({
        error: 'Bu çalışma alanında aynı isimde bir proje zaten mevcuttur.',
      });
    }

    const keyPair = generateIngestionKey();
    const project = storage.createProject({
      owner_user_id: request.authUser!.sub,
      name,
      engine_version: engineVersion,
      target_platform: targetPlatform,
      ingestion_key_hash: keyPair.keyHash,
      ingestion_key_prefix: keyPair.keyPrefix,
    });

    // FR-4.2.3: Varsayılan 3 donanım segmentini otomatik tanımla
    for (const dp of DEFAULT_HARDWARE_PROFILES) {
      storage.upsertHardwareProfile(project.id, dp);
    }

    const apiBaseUrl = process.env.PUBLIC_API_URL ?? 'http://localhost:3001';
    return reply.code(201).send({
      project: {
        id: project.id,
        name: project.name,
        engine_version: project.engine_version,
        target_platform: project.target_platform,
        ingestion_key_prefix: project.ingestion_key_prefix,
        created_at: project.created_at,
      },
      // FR-4.2.2: Açık anahtar yalnızca üretim anında bir kez döndürülür
      ingestion_key_once: keyPair.plainKey,
      unity_snippet: buildUnitySnippet(project.id, keyPair.plainKey, apiBaseUrl),
      hardware_profiles: storage.listHardwareProfiles(project.id),
    });
  });

  // Anahtar yenileme / iptal (FR-4.2.4)
  app.post('/v1/workspace/projects/:projectId/rotate-key', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const keyPair = generateIngestionKey();
    storage.rotateProjectKey(project.id, keyPair.keyHash, keyPair.keyPrefix);
    const apiBaseUrl = process.env.PUBLIC_API_URL ?? 'http://localhost:3001';

    return reply.send({
      project_id: project.id,
      ingestion_key_prefix: keyPair.keyPrefix,
      ingestion_key_once: keyPair.plainKey,
      unity_snippet: buildUnitySnippet(project.id, keyPair.plainKey, apiBaseUrl),
      message: 'Eski alım anahtarı iptal edildi; yeni anahtar yalnızca bu ekranda bir kez gösterilmektedir.',
    });
  });

  // Donanım profillerini getir (UC-03)
  app.get('/v1/workspace/projects/:projectId/profiles', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const stats = storage.getProjectTelemetryStats(project.id);
    return reply.send({
      profiles: storage.listHardwareProfiles(project.id),
      tier_session_counts: stats.tier_counts,
    });
  });

  // Donanım profillerini güncelle (FR-4.3.1)
  app.put('/v1/workspace/projects/:projectId/profiles', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const body = (request.body ?? {}) as {
      profiles?: Array<{
        tier_code: ProfileTier;
        display_name: string;
        min_ram_mb: number;
        max_ram_mb: number;
        min_vram_mb: number;
        max_vram_mb: number;
        min_cpu_cores: number;
        target_frame_time_ms: number;
      }>;
    };

    if (!Array.isArray(body.profiles) || body.profiles.length < 3) {
      return reply.code(400).send({ error: 'En az üç donanım profili (HP-LOW, HP-MID, HP-HIGH) tanımlanmalıdır.' });
    }

    const allowedTiers = new Set<ProfileTier>(['HP-LOW', 'HP-MID', 'HP-HIGH']);
    for (const p of body.profiles) {
      if (!allowedTiers.has(p.tier_code)) {
        return reply.code(400).send({ error: `Geçersiz donanım profil kodu: ${String(p.tier_code)}` });
      }
      if (p.min_ram_mb < 0 || p.max_ram_mb < p.min_ram_mb) {
        return reply.code(400).send({ error: `${p.tier_code} profilinde RAM aralığı geçersiz.` });
      }
      if (p.min_vram_mb < 0 || p.max_vram_mb < p.min_vram_mb) {
        return reply.code(400).send({ error: `${p.tier_code} profilinde VRAM aralığı geçersiz.` });
      }
      if (p.min_cpu_cores < 1 || p.target_frame_time_ms <= 0) {
        return reply.code(400).send({ error: `${p.tier_code} profilinde CPU çekirdek veya hedef kare süresi geçersiz.` });
      }
    }

    for (const p of body.profiles) {
      storage.upsertHardwareProfile(project.id, p);
    }

    return reply.send({
      message: 'Donanım segmenti matrisi güncellendi.',
      profiles: storage.listHardwareProfiles(project.id),
    });
  });

  // Mini cihaz eşleştirme testi (UC-03 canlı doğrulama)
  app.post('/v1/workspace/projects/:projectId/profiles/match-test', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const body = (request.body ?? {}) as {
      cpu_cores?: number;
      system_ram_mb?: number;
      gpu_vram_mb?: number;
    };
    const profiles = storage.listHardwareProfiles(project.id);
    const result = matchHardwareProfile(
      {
        cpu_cores: Number(body.cpu_cores ?? 4),
        system_ram_mb: Number(body.system_ram_mb ?? 16384),
        gpu_vram_mb: Number(body.gpu_vram_mb ?? 6144),
      },
      profiles,
    );
    return reply.send(result);
  });
}
