using System;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// Tek bir kare/pencere örneğini tutan değer tipi (struct).
    /// Sabit boyutlu halka tamponda GC tahsisi (allocation) yaratmaması için class yerine struct olarak tanımlanmıştır (FR-4.4.1).
    /// </summary>
    [Serializable]
    public struct TelemetrySample
    {
        public long timestamp_ms;
        public string scene_name;
        public int elapsed_scene_sec;
        public float fps_avg;
        public float frame_time_p95_ms;
        public float managed_ram_mb;
        public float vram_mb; // Canlı VRAM sayacı okunamadığında -1 (Graceful Fallback - SI-3.2.1)
        public int draw_calls;
        public int user_hitch_flag; // Oyuncu F8 tuşuna bastığında 1 (FR-4.3.6)
    }

    /// <summary>
    /// 6698 Sayılı KVKK veri minimizasyonuna uygun anonim donanım özeti (FR-4.3.4, NFR-5.2.3).
    /// IP, MAC, kullanıcı adı veya sabit cihaz hash'i kesinlikle içermez.
    /// </summary>
    [Serializable]
    public class DeviceSummary
    {
        public string os_family;
        public int cpu_cores;
        public int system_ram_mb;
        public string gpu_name;
        public int gpu_vram_mb;
        public string graphics_api;
    }

    [Serializable]
    public class TelemetryBatchPayload
    {
        public string session_id;
        public string build_version;
        public string engine_version;
        public DeviceSummary device_summary;
        public TelemetrySample[] samples;
    }
}
