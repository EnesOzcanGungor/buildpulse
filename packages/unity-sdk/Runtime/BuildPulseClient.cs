using System;
using System.Threading;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// BuildPulse Unity 6 LTS SDK giriş bileşeni.
    /// 5–10 saniyelik periyotlarla Gzip sıkıştırmalı toplu telemetri gönderir.
    /// Hem Yeni Input System hem Eski Input Manager ile uyumludur.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class BuildPulseClient : MonoBehaviour
    {
        private static BuildPulseClient _instance;

        [Header("BuildPulse Bağlantı Ayarları")]
        [SerializeField] private string projectId = "";
        [SerializeField] private string ingestionKey = "";
        [SerializeField] private string endpointUrl = "http://127.0.0.1:3001/v1/telemetry/batch";
        [SerializeField] private string buildVersion = "1.0.0";

        [Header("Örnekleme Ayarları")]
        [SerializeField, Range(5f, 10f)] private float flushIntervalSec = 5f;
        [SerializeField] private int ringBufferCapacity = 600;

        private BuildPulseRingBuffer _ringBuffer;
        private BuildPulseRecorder _recorder;
        private BuildPulseTransport _transport;
        private BuildPulseKvkkOverlay _overlay;
        private CancellationTokenSource _cts;

        // 1 saniyelik pencere içinde gerçek P95 hesabı için sabit GC-siz dizi
        private float[] _frameMsScratch;
        private int _sampleFrames;

        private float _sceneEnterTime;
        private float _sampleAccumSec;
        private float _flushAccumSec;
        private int _frameCountInWindow;
        private bool _pendingUserHitch;
        private bool _isFlushing;

        public void Configure(string newProjectId, string newIngestionKey, string newEndpointUrl, string newBuildVersion)
        {
            projectId = newProjectId;
            ingestionKey = newIngestionKey;
            endpointUrl = newEndpointUrl;
            buildVersion = string.IsNullOrWhiteSpace(newBuildVersion) ? Application.version : newBuildVersion;
            if (_transport != null)
            {
                _transport.EndpointUrl = endpointUrl;
                _transport.IngestionKey = ingestionKey;
            }
        }

        public void SetFlushInterval(float seconds)
        {
            flushIntervalSec = Mathf.Clamp(seconds, 5f, 10f);
        }

        private void Awake()
        {
            if (_instance != null && _instance != this)
            {
                Destroy(gameObject);
                return;
            }
            _instance = this;
            DontDestroyOnLoad(gameObject);

            _cts = new CancellationTokenSource();
            _frameMsScratch = new float[512];
            _ringBuffer = new BuildPulseRingBuffer(ringBufferCapacity);
            _recorder = new BuildPulseRecorder();
            _transport = new BuildPulseTransport(endpointUrl, ingestionKey);

            _overlay = gameObject.GetComponent<BuildPulseKvkkOverlay>() ?? gameObject.AddComponent<BuildPulseKvkkOverlay>();
            _overlay.Initialize();

            _sceneEnterTime = Time.realtimeSinceStartup;
            SceneManager.sceneLoaded += OnSceneLoaded;
        }

        private void OnSceneLoaded(Scene scene, LoadSceneMode mode)
        {
            // Yalnızca tam sahne geçişinde (Single) ısınma sayacını sıfırla; Additive yüklemelerde sıfırlama
            if (mode == LoadSceneMode.Single)
            {
                _sceneEnterTime = Time.realtimeSinceStartup;
            }
        }

        private static bool WasF8Pressed()
        {
            try
            {
#if ENABLE_INPUT_SYSTEM && BUILDPULSE_INPUT_SYSTEM
                var kb = UnityEngine.InputSystem.Keyboard.current;
                if (kb != null && kb.f8Key.wasPressedThisFrame) return true;
#endif
#if ENABLE_LEGACY_INPUT_MANAGER
                if (Input.GetKeyDown(KeyCode.F8)) return true;
#endif
            }
            catch (Exception)
            {
            }
            return false;
        }

        private static bool WasF9Pressed()
        {
            try
            {
#if ENABLE_INPUT_SYSTEM && BUILDPULSE_INPUT_SYSTEM
                var kb = UnityEngine.InputSystem.Keyboard.current;
                if (kb != null && kb.f9Key.wasPressedThisFrame) return true;
#endif
#if ENABLE_LEGACY_INPUT_MANAGER
                if (Input.GetKeyDown(KeyCode.F9)) return true;
#endif
            }
            catch (Exception)
            {
            }
            return false;
        }

        private void Update()
        {
            // F9 ile anlık Opt-Out / Opt-In geçişi
            if (WasF9Pressed() && _overlay.HasAnsweredConsent)
            {
                bool next = !_overlay.TelemetryAllowed;
                _overlay.SetConsent(next);
                if (!next)
                {
                    _ringBuffer.Clear();
                    _sampleFrames = 0;
                }
            }

            // Açık rıza (Opt-In) verilmeden hiçbir örnek toplanmaz veya paket gönderilmez
            if (!_overlay.TelemetryAllowed)
            {
                return;
            }

            // F8 ile kullanıcı takılma (hitch) işaretleme
            if (WasF8Pressed())
            {
                _pendingUserHitch = true;
                _overlay.TriggerHitchToast();
            }

            float dt = Time.unscaledDeltaTime;
            float frameMs = dt * 1000f;
            if (_sampleFrames < _frameMsScratch.Length)
            {
                _frameMsScratch[_sampleFrames++] = frameMs;
            }
            _frameCountInWindow++;
            _sampleAccumSec += dt;
            _flushAccumSec += dt;

            if (_sampleAccumSec >= 1.0f)
            {
                float avgFps = _frameCountInWindow / _sampleAccumSec;
                float p95FrameMs = ComputeWindowP95();
                int elapsedSceneSec = Mathf.FloorToInt(Time.realtimeSinceStartup - _sceneEnterTime);

                TelemetrySample sample = _recorder.CaptureSample(
                    elapsedSceneSec,
                    avgFps,
                    p95FrameMs,
                    _pendingUserHitch
                );
                _ringBuffer.Push(in sample);

                _sampleAccumSec = 0f;
                _frameCountInWindow = 0;
                _sampleFrames = 0;
                _pendingUserHitch = false;
            }

            if (_flushAccumSec >= flushIntervalSec && !_isFlushing && _ringBuffer.Count > 0)
            {
                _flushAccumSec = 0f;
                _ = FlushAsync();
            }
        }

        private float ComputeWindowP95()
        {
            if (_sampleFrames <= 0) return 0f;
            Array.Sort(_frameMsScratch, 0, _sampleFrames);
            int idx = Mathf.Clamp(Mathf.CeilToInt(_sampleFrames * 0.95f) - 1, 0, _sampleFrames - 1);
            return _frameMsScratch[idx];
        }

        private async System.Threading.Tasks.Task FlushAsync()
        {
            _isFlushing = true;
            try
            {
                TelemetrySample[] batch = _ringBuffer.PeekBatch(120, out int epoch);
                if (batch.Length == 0) return;

                var payload = new TelemetryBatchPayload
                {
                    session_id = _recorder.SessionId,
                    build_version = buildVersion,
                    engine_version = $"Unity {Application.unityVersion}",
                    device_summary = _recorder.CachedDeviceSummary,
                    samples = batch
                };

                bool sent = await _transport.SendBatchAsync(payload, _cts != null ? _cts.Token : CancellationToken.None);
                if (sent)
                {
                    _ringBuffer.CommitDrain(batch.Length, epoch);
                }
            }
            catch (Exception)
            {
                // Oyunu asla çökertme
            }
            finally
            {
                _isFlushing = false;
            }
        }

        private void OnDestroy()
        {
            if (_instance == this)
            {
                _instance = null;
            }
            SceneManager.sceneLoaded -= OnSceneLoaded;
            if (_cts != null)
            {
                _cts.Cancel();
                _cts.Dispose();
                _cts = null;
            }
            _recorder?.Dispose();
        }
    }
}
