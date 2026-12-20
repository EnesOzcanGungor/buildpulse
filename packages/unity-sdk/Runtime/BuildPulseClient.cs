using System;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// BuildPulse Unity 6 LTS SDK giriş bileşeni (Tek MonoBehaviour entegrasyonu — NFR-5.3.1).
    /// 5–10 saniyelik periyotlarla Gzip sıkıştırmalı toplu telemetri gönderir (CI-3.3.2).
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class BuildPulseClient : MonoBehaviour
    {
        [Header("BuildPulse Bağlantı Ayarları")]
        [SerializeField] private string projectId = "";
        [SerializeField] private string ingestionKey = "";
        [SerializeField] private string endpointUrl = "https://panel.buildpulse.dev/v1/telemetry/batch";
        [SerializeField] private string buildVersion = "0.4.2-beta";

        [Header("Örnekleme Ayarları")]
        [SerializeField, Range(5f, 10f)] private float flushIntervalSec = 5f;
        [SerializeField] private int ringBufferCapacity = 600;

        private BuildPulseRingBuffer _ringBuffer;
        private BuildPulseRecorder _recorder;
        private BuildPulseTransport _transport;
        private BuildPulseKvkkOverlay _overlay;

        private float _sceneEnterTime;
        private float _sampleAccumSec;
        private float _flushAccumSec;
        private int _frameCountInWindow;
        private float _maxFrameTimeInWindow;
        private bool _pendingUserHitch;
        private bool _isFlushing;

        public void Configure(string newProjectId, string newIngestionKey, string newEndpointUrl, string newBuildVersion)
        {
            projectId = newProjectId;
            ingestionKey = newIngestionKey;
            endpointUrl = newEndpointUrl;
            buildVersion = newBuildVersion;
            if (_transport != null)
            {
                _transport.EndpointUrl = endpointUrl;
                _transport.IngestionKey = ingestionKey;
            }
        }

        private void Awake()
        {
            DontDestroyOnLoad(gameObject);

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
            _sceneEnterTime = Time.realtimeSinceStartup;
        }

        private void Update()
        {
            // FR-4.3.3: F9 ile anlık Opt-Out / Opt-In geçişi
            if (Input.GetKeyDown(KeyCode.F9) && _overlay.HasAnsweredConsent)
            {
                bool next = !_overlay.TelemetryAllowed;
                _overlay.SetConsent(next);
                if (!next)
                {
                    _ringBuffer.Clear();
                }
            }

            // FR-4.3.2: Açık rıza (Opt-In) verilmeden hiçbir örnek toplanmaz veya paket gönderilmez
            if (!_overlay.TelemetryAllowed)
            {
                return;
            }

            // FR-4.3.6: F8 ile kullanıcı takılma (hitch) işaretleme
            if (Input.GetKeyDown(KeyCode.F8))
            {
                _pendingUserHitch = true;
                _overlay.TriggerHitchToast();
            }

            float dt = Time.unscaledDeltaTime;
            float frameMs = dt * 1000f;
            if (frameMs > _maxFrameTimeInWindow) _maxFrameTimeInWindow = frameMs;
            _frameCountInWindow++;
            _sampleAccumSec += dt;
            _flushAccumSec += dt;

            if (_sampleAccumSec >= 1.0f)
            {
                float avgFps = _frameCountInWindow / _sampleAccumSec;
                int elapsedSceneSec = Mathf.FloorToInt(Time.realtimeSinceStartup - _sceneEnterTime);

                TelemetrySample sample = _recorder.CaptureSample(
                    elapsedSceneSec,
                    avgFps,
                    _maxFrameTimeInWindow,
                    _pendingUserHitch
                );
                _ringBuffer.Push(in sample);

                _sampleAccumSec = 0f;
                _frameCountInWindow = 0;
                _maxFrameTimeInWindow = 0f;
                _pendingUserHitch = false;
            }

            if (_flushAccumSec >= flushIntervalSec && !_isFlushing && _ringBuffer.Count > 0)
            {
                _flushAccumSec = 0f;
                _ = FlushAsync();
            }
        }

        private async System.Threading.Tasks.Task FlushAsync()
        {
            _isFlushing = true;
            try
            {
                TelemetrySample[] batch = _ringBuffer.DrainBatch(120);
                if (batch.Length == 0) return;

                var payload = new TelemetryBatchPayload
                {
                    session_id = _recorder.SessionId,
                    build_version = buildVersion,
                    engine_version = $"Unity {Application.unityVersion}",
                    device_summary = _recorder.CachedDeviceSummary,
                    samples = batch
                };

                await _transport.SendBatchAsync(payload);
            }
            catch (Exception)
            {
                // Oyunu asla çökertme (NFR-5.3.2)
            }
            finally
            {
                _isFlushing = false;
            }
        }

        private void OnDestroy()
        {
            SceneManager.sceneLoaded -= OnSceneLoaded;
            _recorder?.Dispose();
        }
    }
}
