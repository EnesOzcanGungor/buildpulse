using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// Gzip sıkıştırmalı (<= 64 KB) asenkron HTTP/JSON aktarım katmanı (CI-3.3.2, CI-3.3.4, NFR-5.3.2).
    /// Sunucu tamamen erişilemez olsa dahi oyunun çökmesine kesinlikle izin vermez.
    /// </summary>
    public sealed class BuildPulseTransport
    {
        private const int MaxCompressedBytes = 64 * 1024;
        private static readonly int[] RetryDelaysMs = { 5000, 10000, 20000 }; // CI-3.3.4 üstel geri çekilme

        public string EndpointUrl { get; set; }
        public string IngestionKey { get; set; }

        public BuildPulseTransport(string endpointUrl, string ingestionKey)
        {
            EndpointUrl = endpointUrl;
            IngestionKey = ingestionKey;
        }

        public static byte[] CompressGzip(byte[] rawUtf8)
        {
            using var ms = new MemoryStream();
            using (var gz = new GZipStream(ms, CompressionLevel.Fastest, true))
            {
                gz.Write(rawUtf8, 0, rawUtf8.Length);
            }
            return ms.ToArray();
        }

        public async Task<bool> SendBatchAsync(TelemetryBatchPayload payload)
        {
            if (string.IsNullOrWhiteSpace(EndpointUrl) || string.IsNullOrWhiteSpace(IngestionKey))
            {
                return false;
            }

            byte[] gzipped;
            try
            {
                string json = JsonUtility.ToJson(payload);
                byte[] utf8 = Encoding.UTF8.GetBytes(json);
                gzipped = CompressGzip(utf8);
                if (gzipped.Length > MaxCompressedBytes)
                {
                    Debug.LogWarning($"[BuildPulse SDK] Paket 64 KB üst sınırını aştı ({gzipped.Length} bayt), gönderim atlandı.");
                    return false;
                }
            }
            catch (Exception)
            {
                return false;
            }

            for (int attempt = 0; attempt <= RetryDelaysMs.Length; attempt++)
            {
                try
                {
                    using var req = new UnityWebRequest(EndpointUrl, "POST");
                    req.uploadHandler = new UploadHandlerRaw(gzipped);
                    req.downloadHandler = new DownloadHandlerBuffer();
                    req.timeout = 5; // CI-3.3.4: 5 sn zaman aşımı
                    req.SetRequestHeader("Content-Type", "application/json");
                    req.SetRequestHeader("Content-Encoding", "gzip");
                    req.SetRequestHeader("X-Ingestion-Key", IngestionKey);

                    var op = req.SendWebRequest();
                    while (!op.isDone)
                    {
                        await Task.Yield();
                    }

                    if (req.result == UnityWebRequest.Result.Success || req.responseCode == 202)
                    {
                        return true;
                    }

                    // 4xx hatalarında yeniden deneme yapma (anahtar iptal / şema hatası)
                    if (req.responseCode >= 400 && req.responseCode < 500)
                    {
                        return false;
                    }
                }
                catch (Exception)
                {
                    // Oyun hiçbir koşulda çökmemeli (NFR-5.3.2)
                }

                if (attempt < RetryDelaysMs.Length)
                {
                    await Task.Delay(RetryDelaysMs[attempt]);
                }
            }

            return false;
        }
    }
}
