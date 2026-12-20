# BuildPulse Unity 6 LTS SDK — Hızlı Başlangıç Kılavuzu (`NFR-5.3.1`)

Bu 1 sayfalık kılavuzla Unity 6 LTS (`6000.0+`) projenize BuildPulse telemetri istemcisini **30 dakikadan kısa sürede** entegre edebilirsiniz.

## 1. Paketi Projeye Ekleme (UPM)
1. BuildPulse deposundaki `packages/unity-sdk/` klasörünü projenize kopyalayın veya Unity Package Manager üzerinden **Add package from disk...** ile `packages/unity-sdk/package.json` dosyasını seçin.
2. Unity `BuildPulse.Telemetry` assembly tanımını otomatik olarak derleyecektir.

## 2. İlk Açılış Nesnesini Oluşturma
1. Oyunun ilk yüklenen sahnesinde (`Bootstrap` / `MainMenu`) boş bir `GameObject` oluşturup adını **`BuildPulseAgent`** yapın.
2. **`BuildPulseClient`** bileşenini ekleyin.
3. BuildPulse Web Paneli > **1. Projeler & API Key** ekranından aldığınız `project_id` ve `bp_live_...` anahtarını Inspector alanlarına (veya aşağıdaki başlangıç koduna) girin:

```csharp
using UnityEngine;
using BuildPulse.Telemetry;

public class GameBootstrap : MonoBehaviour
{
    [SerializeField] private BuildPulseClient buildPulse;

    void Awake()
    {
        buildPulse.Configure(
            projectId: "PROJE-UUID-BURAYA",
            ingestionKey: "bp_live_ANAHTAR_BURAYA",
            endpointUrl: "http://127.0.0.1:3001/v1/telemetry/batch",
            buildVersion: Application.version
        );
    }
}
```

## 3. Gizlilik ve Oyun İçi Kısayollar (`WF-04`)
- **İlk Açılış:** Testçiye **6698 Sayılı KVKK Açık Rıza (`Opt-In / Opt-Out`)** ekranı gösterilir. Onay verilmeden tek bir ağ paketi gönderilmez (`FR-4.3.2`).
- **`F8`:** Testçi oynarken takılma hissettiğinde anlık işaretleme yapar (`user_hitch_flag = 1`) ve sol üstte 2 sn yarı saydam bilgi şeridi görünür (`FR-4.3.6`).
- **`F9`:** Testçi dilediği an telemetriyi durdurup yeniden açabilir (`FR-4.3.3`).

## 4. Veri Akışını Doğrulama
Oyunu Play modunda 15 saniye çalıştırıp Web Paneli > **3. Darboğaz Raporu** sekmesini yenileyin; anonim oturumunuz (`UUID v4`) ve donanım segmentiniz (`HP-LOW/MID/HIGH`) listede görünecektir.
