using System;
using Unity.Profiling;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// Unity 6 LTS ProfilerRecorder ve SystemInfo API sarmalayıcısı (SI-3.2.1, FR-4.3.4).
    /// Sürücü canlı GPU/VRAM sayacını desteklemiyorsa hata fırlatmadan -1 değeriyle devam eder (Graceful Fallback).
    /// </summary>
    public sealed class BuildPulseRecorder : IDisposable
    {
        private ProfilerRecorder _mainThreadTimeRecorder;
        private ProfilerRecorder _gcReservedMemoryRecorder;
        private ProfilerRecorder _drawCallsRecorder;
        private bool _disposed;

        public string SessionId { get; }
        public DeviceSummary CachedDeviceSummary { get; }

        public BuildPulseRecorder()
        {
            // Kalıcı donanım hash'i yerine her oturumda rastgele UUID v4 (FR-4.3.4)
            SessionId = Guid.NewGuid().ToString("D");
            CachedDeviceSummary = BuildAnonymousDeviceSummary();

            TryStartRecorders();
        }

        private void TryStartRecorders()
        {
            try
            {
                _mainThreadTimeRecorder = ProfilerRecorder.StartNew(ProfilerCategory.Internal, "Main Thread", 30);
                _gcReservedMemoryRecorder = ProfilerRecorder.StartNew(ProfilerCategory.Memory, "GC Reserved Memory");
                _drawCallsRecorder = ProfilerRecorder.StartNew(ProfilerCategory.Render, "Draw Calls Count");
            }
            catch (Exception)
            {
                // Graceful fallback: Bazı hedef platformlarda sayaçlar kullanılamayabilir (NFR-5.3.2)
            }
        }

        private static DeviceSummary BuildAnonymousDeviceSummary()
        {
            string osRaw = SystemInfo.operatingSystem ?? "Unknown OS";
            string osFamily = osRaw.Contains("Windows") ? "Windows 64-bit"
                            : osRaw.Contains("Linux") ? "Linux 64-bit"
                            : osRaw.Contains("Mac") ? "macOS 64-bit"
                            : "PC 64-bit";

            int staticVram = SystemInfo.graphicsMemorySize > 0 ? SystemInfo.graphicsMemorySize : -1;

            return new DeviceSummary
            {
                os_family = osFamily,
                cpu_cores = Math.Max(1, SystemInfo.processorCount),
                system_ram_mb = Math.Max(512, SystemInfo.systemMemorySize),
                gpu_name = string.IsNullOrEmpty(SystemInfo.graphicsDeviceName) ? "Unknown GPU" : SystemInfo.graphicsDeviceName,
                gpu_vram_mb = staticVram,
                graphics_api = SystemInfo.graphicsDeviceType.ToString()
            };
        }

        public TelemetrySample CaptureSample(int elapsedSceneSec, float avgFps, float p95FrameTimeMs, bool userHitchFlag)
        {
            float managedRamMb;
            if (_gcReservedMemoryRecorder.Valid && _gcReservedMemoryRecorder.LastValue > 0)
            {
                managedRamMb = _gcReservedMemoryRecorder.LastValue / (1024f * 1024f);
            }
            else
            {
                managedRamMb = GC.GetTotalMemory(false) / (1024f * 1024f);
            }

            int drawCalls = _drawCallsRecorder.Valid ? (int)_drawCallsRecorder.LastValue : 0;

            float frameTimeMs = p95FrameTimeMs;
            if (_mainThreadTimeRecorder.Valid && _mainThreadTimeRecorder.LastValue > 0)
            {
                float measured = _mainThreadTimeRecorder.LastValue * 1e-6f;
                if (measured > frameTimeMs) frameTimeMs = measured;
            }

            string sceneName = SceneManager.GetActiveScene().name;
            if (string.IsNullOrEmpty(sceneName)) sceneName = "UnnamedScene";

            return new TelemetrySample
            {
                timestamp_ms = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                scene_name = sceneName,
                elapsed_scene_sec = elapsedSceneSec,
                fps_avg = (float)Math.Round(avgFps, 1),
                frame_time_p95_ms = (float)Math.Round(frameTimeMs, 2),
                managed_ram_mb = (float)Math.Round(managedRamMb, 1),
                vram_mb = -1f, // Canlı sürücü VRAM sayacı yoksa zarif geri dönüş (SI-3.2.1)
                draw_calls = Math.Max(0, drawCalls),
                user_hitch_flag = userHitchFlag ? 1 : 0
            };
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _mainThreadTimeRecorder.Dispose();
            _gcReservedMemoryRecorder.Dispose();
            _drawCallsRecorder.Dispose();
        }
    }
}
