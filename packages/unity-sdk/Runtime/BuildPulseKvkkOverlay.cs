using UnityEngine;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// WF-04: Oyun İçi KVKK Açık Rıza (Opt-In / Opt-Out) ekranı ve F8/F9 kısayol katmanı (UI-3.1.5, FR-4.3.2, FR-4.3.3, FR-4.3.6).
    /// </summary>
    public sealed class BuildPulseKvkkOverlay : MonoBehaviour
    {
        private const string ConsentPrefsKey = "BuildPulse.KvkkConsent";

        public bool HasAnsweredConsent { get; private set; }
        public bool TelemetryAllowed { get; private set; }

        private float _hitchToastRemainingSec;
        private string _statusToast = "";

        public void Initialize()
        {
            if (PlayerPrefs.HasKey(ConsentPrefsKey))
            {
                HasAnsweredConsent = true;
                TelemetryAllowed = PlayerPrefs.GetInt(ConsentPrefsKey, 0) == 1;
            }
            else
            {
                HasAnsweredConsent = false;
                TelemetryAllowed = false;
            }
        }

        public void SetConsent(bool allow)
        {
            HasAnsweredConsent = true;
            TelemetryAllowed = allow;
            PlayerPrefs.SetInt(ConsentPrefsKey, allow ? 1 : 0);
            PlayerPrefs.Save();
            ShowToast(allow ? "Anonim performans telemetrisi etkinleştirildi." : "Telemetri kapatıldı (Opt-Out).");
        }

        public void TriggerHitchToast()
        {
            ShowToast("BuildPulse: Takılma işaretlendi (F8)");
        }

        private void ShowToast(string msg)
        {
            _statusToast = msg;
            _hitchToastRemainingSec = 2.0f; // UI-3.1.5: 2 saniye görünür
        }

        private void Update()
        {
            if (_hitchToastRemainingSec > 0f)
            {
                _hitchToastRemainingSec -= Time.unscaledDeltaTime;
            }
        }

        private void OnGUI()
        {
            if (!HasAnsweredConsent)
            {
                // İlk açılış KVKK Açık Rıza Penceresi (WF-04)
                float w = 500f;
                float h = 230f;
                var rect = new Rect((Screen.width - w) * 0.5f, (Screen.height - h) * 0.5f, w, h);
                GUI.Box(rect, "BuildPulse — 6698 Sayılı KVKK Aydınlatma ve Açık Rıza");

                GUI.Label(
                    new Rect(rect.x + 20, rect.y + 38, w - 40, 110),
                    "Bu test sürümünde yalnızca anonim FPS, kare süresi, RAM/VRAM, Draw Call ve donanım segmenti " +
                    "özeti toplanır. Ad, e-posta, IP/MAC adresi veya dosya yolu kesinlikle kaydedilmez.\n\n" +
                    "Oyun sırasında [F8] ile takılma işaretleyebilir, [F9] ile telemetriyi dilediğiniz an kapatabilirsiniz."
                );

                if (GUI.Button(new Rect(rect.x + 20, rect.y + 165, 220, 42), "Kabul Et ve Oyna (Opt-In)"))
                {
                    SetConsent(true);
                }
                if (GUI.Button(new Rect(rect.x + 260, rect.y + 165, 220, 42), "Telemetri Göndermeden Oyna"))
                {
                    SetConsent(false);
                }
                return;
            }

            if (_hitchToastRemainingSec > 0f)
            {
                // UI-3.1.5: Sol üst köşede ekran alanının %5'inden azını kaplayan yarı saydam şerit
                var toastRect = new Rect(14f, 14f, 290f, 30f);
                var prevColor = GUI.color;
                GUI.color = new Color(0.06f, 0.09f, 0.16f, 0.78f);
                GUI.Box(toastRect, GUIContent.none);
                GUI.color = Color.white;
                GUI.Label(new Rect(24f, 19f, 270f, 22f), _statusToast);
                GUI.color = prevColor;
            }
        }
    }
}
