using System;
using UnityEngine;

namespace BuildPulse.Telemetry
{
    [Serializable]
    public sealed class BuildPulseRuntimeConfig
    {
        public bool enabled = true;
        public string projectId = "";
        public string ingestionKey = "";
        public string endpointUrl = "http://127.0.0.1:3001/v1/telemetry/batch";
        public string buildVersion = "1.0.0";
        public float flushIntervalSec = 5f;
    }

    /// <summary>
    /// Assets/Resources/BuildPulseConfig.json dosyasını okuyarak sahne YAML dosyasına
    /// dokunmadan BuildPulseClient bileşenini çalışma zamanında otomatik başlatır.
    /// </summary>
    internal static class BuildPulseAutoBootstrap
    {
        private const string ConfigResourcePath = "BuildPulseConfig";

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Initialize()
        {
            if (UnityEngine.Object.FindAnyObjectByType<BuildPulseClient>() != null)
            {
                return;
            }

            var asset = Resources.Load<TextAsset>(ConfigResourcePath);
            if (asset == null || string.IsNullOrWhiteSpace(asset.text))
            {
                return;
            }

            BuildPulseRuntimeConfig config;
            try
            {
                config = JsonUtility.FromJson<BuildPulseRuntimeConfig>(asset.text);
            }
            catch (Exception)
            {
                Debug.LogWarning("[BuildPulse SDK] BuildPulseConfig.json ayrıştırılamadı.");
                return;
            }

            if (config == null || !config.enabled || string.IsNullOrWhiteSpace(config.ingestionKey))
            {
                return;
            }

            var agent = new GameObject("[BuildPulseAgent]");
            var client = agent.AddComponent<BuildPulseClient>();
            client.Configure(config.projectId, config.ingestionKey, config.endpointUrl, config.buildVersion);
            client.SetFlushInterval(config.flushIntervalSec);
        }
    }
}
