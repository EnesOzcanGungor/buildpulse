using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// Gzip sıkıştırmalı (<= 64 KB) asenkron HTTP/JSON aktarım katmanı.
    /// Sunucu tamamen erişilemez olsa dahi oyunun çökmesine kesinlikle izin vermez.
    /// </summary>
    public sealed class BuildPulseTransport
    {
        private const int MaxCompressedBytes = 64 * 1024;
        private static readonly int[] RetryDelaysMs = { 5000, 10000, 20000 };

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
            using (var gz = new GZipStream(ms, System.IO.Compression.CompressionLevel.Fastest, true))
            {
                gz.Write(rawUtf8, 0, rawUtf8.Length);
            }
            return ms.ToArray();
        }

        public async Task<bool> SendBatchAsync(TelemetryBatchPayload payload, CancellationToken cancellationToken = default)
        {
            if (cancellationToken.IsCancellationRequested ||
                string.IsNullOrWhiteSpace(EndpointUrl) ||
                string.IsNullOrWhiteSpace(IngestionKey))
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
                if (cancellationToken.IsCancellationRequested)
                {
                    return false;
                }

                try
                {
                    using var req = new UnityWebRequest(EndpointUrl, "POST");
                    req.uploadHandler = new UploadHandlerRaw(gzipped);
                    req.downloadHandler = new DownloadHandlerBuffer();
                    req.timeout = 5;
                    req.SetRequestHeader("Content-Type", "application/json");
                    req.SetRequestHeader("Content-Encoding", "gzip");
                    req.SetRequestHeader("X-Ingestion-Key", IngestionKey);

                    var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    using var ctr = cancellationToken.Register(() =>
                    {
                        try { req.Abort(); } catch (Exception) { }
                        tcs.TrySetResult(false);
                    });

                    var op = req.SendWebRequest();
                    op.completed += _ => tcs.TrySetResult(true);

                    bool completed = await tcs.Task;
                    if (!completed || cancellationToken.IsCancellationRequested)
                    {
                        return false;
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
                    // Oyun hiçbir koşulda çökmemeli
                }

                if (attempt < RetryDelaysMs.Length)
                {
                    try
                    {
                        await Task.Delay(RetryDelaysMs[attempt], cancellationToken);
                    }
                    catch (OperationCanceledException)
                    {
                        return false;
                    }
                }
            }

            return false;
        }
    }
}
