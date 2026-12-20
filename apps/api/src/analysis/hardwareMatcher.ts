export type ProfileTier = 'HP-LOW' | 'HP-MID' | 'HP-HIGH';

export interface HardwareProfile {
  id: string;
  project_id: string;
  tier_code: ProfileTier;
  display_name: string;
  min_ram_mb: number;
  max_ram_mb: number;
  min_vram_mb: number;
  max_vram_mb: number;
  min_cpu_cores: number;
  target_frame_time_ms: number;
  updated_at: string;
}

export interface DeviceSummary {
  os_family: string;
  cpu_cores: number;
  system_ram_mb: number;
  gpu_name: string;
  gpu_vram_mb: number; // -1: sürücü VRAM sayacını desteklemiyor (graceful fallback)
  graphics_api: string;
}

export const DEFAULT_HARDWARE_PROFILES: Array<Omit<HardwareProfile, 'id' | 'project_id' | 'updated_at'>> = [
  {
    tier_code: 'HP-LOW',
    display_name: 'Düşük Segment (Entegre GPU / 8 GB)',
    min_ram_mb: 0,
    max_ram_mb: 10240,
    min_vram_mb: 0,
    max_vram_mb: 4096,
    min_cpu_cores: 2,
    target_frame_time_ms: 33.3,
  },
  {
    tier_code: 'HP-MID',
    display_name: 'Orta Segment (GTX 1650–RTX 3050 / 16 GB)',
    min_ram_mb: 10241,
    max_ram_mb: 24576,
    min_vram_mb: 4097,
    max_vram_mb: 10240,
    min_cpu_cores: 4,
    target_frame_time_ms: 16.7,
  },
  {
    tier_code: 'HP-HIGH',
    display_name: 'Yüksek Segment (RTX 4060+ / 32 GB+)',
    min_ram_mb: 24577,
    max_ram_mb: 262144,
    min_vram_mb: 10241,
    max_vram_mb: 131072,
    min_cpu_cores: 8,
    target_frame_time_ms: 8.3,
  },
];

function computeWeightedScore(ramMb: number, vramMb: number): number {
  const safeVram = vramMb > 0 ? vramMb : 0;
  // SRS Bölüm 4.3: %60 VRAM + %40 Sistem RAM ağırlıklı donanım puanı
  return 0.6 * safeVram + 0.4 * Math.max(0, ramMb);
}

/**
 * Gelen anonim device_summary bilgisini projenin donanım profili matrisiyle eşleştirir.
 * Tam eşleşmeyen ara donanımlarda ağırlıklı puan (%60 VRAM + %40 RAM) ile en yakın alt profile atar (FR-4.3.5).
 */
export function matchHardwareProfile(
  device: Pick<DeviceSummary, 'cpu_cores' | 'system_ram_mb' | 'gpu_vram_mb'>,
  profiles: HardwareProfile[],
): { tier: ProfileTier; fallbackUsed: boolean; weightedScore: number; reason: string } {
  const ordered = [...profiles].sort((a, b) => {
    const order: Record<ProfileTier, number> = { 'HP-LOW': 0, 'HP-MID': 1, 'HP-HIGH': 2 };
    return order[a.tier_code] - order[b.tier_code];
  });

  const effectiveVram = device.gpu_vram_mb > 0 ? device.gpu_vram_mb : 0;
  const vramMissing = device.gpu_vram_mb <= 0;
  const weightedScore = Math.round(computeWeightedScore(device.system_ram_mb, effectiveVram));

  if (ordered.length === 0) {
    return {
      tier: 'HP-LOW',
      fallbackUsed: true,
      weightedScore,
      reason: 'Proje için tanımlı profil bulunamadığından HP-LOW segmentine atandı.',
    };
  }

  // 1) Tam aralık eşleşmesi (VRAM eksikse yalnızca RAM + CPU üzerinden ara eşleşme dene)
  if (!vramMissing) {
    for (const p of ordered) {
      const ramMatch = device.system_ram_mb >= p.min_ram_mb && device.system_ram_mb <= p.max_ram_mb;
      const vramMatch = effectiveVram >= p.min_vram_mb && effectiveVram <= p.max_vram_mb;
      const cpuMatch = device.cpu_cores >= p.min_cpu_cores;
      if (ramMatch && vramMatch && cpuMatch) {
        return {
          tier: p.tier_code,
          fallbackUsed: false,
          weightedScore,
          reason: `RAM, VRAM ve CPU çekirdek sınırlarıyla tam eşleşti (${p.tier_code}).`,
        };
      }
    }
  }

  // 2) Graceful fallback: Ağırlıklı puan (%60 VRAM + %40 RAM) ile en yakın alt profile ata
  let chosen: HardwareProfile = ordered[0]!;
  for (const p of ordered) {
    const profileMinScore = computeWeightedScore(
      p.min_ram_mb,
      vramMissing ? 0 : p.min_vram_mb,
    );
    if (weightedScore >= profileMinScore && device.cpu_cores >= p.min_cpu_cores) {
      chosen = p;
    }
  }

  return {
    tier: chosen.tier_code,
    fallbackUsed: true,
    weightedScore,
    reason: vramMissing
      ? `Canlı VRAM okunamadı (-1); zarif geri dönüşle (%40 RAM puanı) ${chosen.tier_code} profiline atandı.`
      : `Ara donanım yapılandırması; %60 VRAM + %40 RAM ağırlıklı puanı (${weightedScore}) ile en yakın alt profil (${chosen.tier_code}) seçildi.`,
  };
}
