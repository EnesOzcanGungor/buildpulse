# BuildPulse v1.0

**Bağımsız Oyun Stüdyoları İçin Uzaktan Performans, Bellek Sızıntısı ve Donanım Kıyaslama Platformu**
*Gazi Üniversitesi Teknoloji Fakültesi · Bilgisayar Mühendisliği Bölümü · BMT-315 Yazılım Mühendisliği Dönem Sonu Prototipi (2026–2027)*

---

## 🎯 Problem ve Çözüm

Küçük (2–25 kişilik) bağımsız oyun stüdyoları oyunlarını test oyuncularına dağıttığında *"Level 3 kasıyor"* gibi belirsiz geri bildirimler alır. **Sentry / Crash Reporting** yalnızca ölümcül çökme anını yakalarken **Unity / Unreal Profiler** sadece geliştiricinin kendi bilgisayarında çalışır.

**BuildPulse**, Unity 6 LTS test derlemelerine gömülen hafif C# SDK aracılığıyla düşük ek yüklü (`< %1,5 CPU`, `< 15 MB RAM`) anonim zaman serisi telemetrisi toplar; sahne yüklemesi sonrası ilk 60 saniyelik ısınma (`warm-up`) bölgesini eleyerek kararlı durum (`steady-state`) OLS bellek eğimini, P95 kare süresini ve çizim çağrısı (`draw call`) darboğazlarını hesaplayıp **0–100 Optimizasyon Öncelik Listesi** hâlinde sunar.

---

## 👥 Proje Ekibi

| Öğrenci No | Ad Soyad | Projedeki Rolü |
| :--- | :--- | :--- |
| 24181616068 | Recep Karabulut | Proje Koordinatörü & Backend / Veri Mimarı |
| 23181616412 | Mohammad Musawer Mossini | Frontend & Veri Görselleştirme Geliştiricisi |
| 24181616045 | Ömer Faruk Altun | Oyun Motoru Entegrasyonu & Analiz Geliştiricisi |
| 24181616017 | Enes Özcan Güngör | Test, QA, Güvenlik & Dış Entegrasyon Sorumlusu |

---

## 🏗️ Sistem Mimarisi

```mermaid
flowchart LR
    A["Unity 6 LTS SDK<br/>(Ring Buffer + KVKK Opt-In)"] -->|"Gzip JSON Batch (<= 64 KB)<br/>X-Ingestion-Key"| B["Fastify v5 API<br/>(Ajv + Rate Limit + SSRF/HMAC)"]
    B -->|"İlişkisel ACID"| C[("PostgreSQL 18.7<br/>(Çalışma Zamanı: SQLite PG)")]
    B -->|"Zaman Serisi + 90 Gün TTL"| D[("ClickHouse 26.8 MergeTree<br/>(Çalışma Zamanı: SQLite CH)")]
    D --> E["SceneBottleneckAnalyzer<br/>(60 sn Warm-Up + OLS + Theil-Sen)"]
    E --> F["React 19 + Tailwind v4<br/>Apache ECharts Canvas Paneli"]
    S["Sentry Webhook<br/>(HMAC-SHA256)"] --> B
    E -->|"Cooldown Kontrollü Uyarı"| W["Discord Webhook / SMTP"]
```

---

## ✅ SRS Gereksinim ve Başarı Ölçütü Doğrulaması

| Kod | Hedef / Gereksinim | Gerçekleşen Prototip Sonucu |
| :--- | :--- | :--- |
| `UC-01` | Kayıt, KVKK Onayı, bcrypt(12), JWT (8 sa), 5 hatalı deneme kilit (`429`) | **Doğrulandı** (`api_security_kvkk.test.ts`) |
| `UC-02` | Proje oluşturma, tek seferlik `bp_live_` anahtarı, SHA-256 saklama, yenileme (`403`) | **Doğrulandı** |
| `UC-03` | `HP-LOW/MID/HIGH` matris, `%60 VRAM + %40 RAM` fallback, `VRAM=-1` zarif geri dönüş | **Doğrulandı** |
| `UC-04` | 60 sn warm-up elemesi, `<120 sn` koruma, OLS/Theil-Sen, 0–100 skor, ECharts, CSV/JSON | **Doğrulandı** |
| `UC-05` | Performans eşik kuralları, aktif/pasif anahtar, `cooldown` tekrarlama önleme | **Doğrulandı** |
| `UC-06` | AES-256-GCM şifreleme, maskeli okuma, SSRF engeli (`400`), Sentry HMAC (`401`) | **Doğrulandı** |
| `BÖ-01` | 50.000+ satır rapor yanıt süresi `< 1.800 ms` | **463 ms** (52.800 satır) |
| `BÖ-03` | 150 Gzip paket `>= %99,5` kayıpsız ve `P95 < 250 ms` | **%100 kayıpsız** |
| `BÖ-05` | 10 kontrollü senaryoda `>= %80` (8/10) darboğaz/sızıntı doğruluğu | **10/10 (%100)** |
| `BR-5.4.1` | 90 günden eski ham telemetri kayıtlarının otomatik KVKK TTL imhası | **Doğrulandı** |

---

## 🚀 Hızlı Başlangıç (Tek Komutla Çalıştırma)

### Gereksinimler
- **Node.js `>= 22.5`** (Yerleşik `node:sqlite` çift veritabanı motoru kullanılır; ek Docker/PostgreSQL kurulumu **gerekmez**.)

### Kurulum ve Başlatma
```bash
# 1. Bağımlılıkları kurun
npm install

# 2. Hem Fastify API (:3001) hem React Web Paneli (:5173) sunucularını başlatın
npm run dev
```

> **Windows PowerShell Notu:** Sistemde PowerShell betik yürütme politikası kısıtlıysa `npm` yerine `npm.cmd` kullanın (`npm.cmd run dev`).

Tarayıcıda **`http://127.0.0.1:5173`** adresini açın ve **"Tek Tıkla Demo Stüdyo Girişi (BMT-315 Sunum)"** düğmesine tıklayın.
- **Demo E-Posta:** `demo@buildpulse.dev`
- **Demo Parola:** `BuildPulse2026!`
- İlk açılışta **52.800+ satır** pilot telemetri (`CyberRunner_Alpha` ve `Anatolia_Odyssey`), 3 donanım segmenti, eşik kuralları ve eşleşen Sentry çökme izi otomatik olarak yüklenir.

### Test ve Derleme
```bash
npm run build   # TypeScript + Vite üretim derlemesi
npm test        # BÖ-01, BÖ-03, BÖ-05 ve güvenlik/KVKK test paketi
```

### Üretim Ortamı (Docker Compose — PostgreSQL 18 + ClickHouse 26)
```bash
docker compose up -d --build
```
Şema dosyaları: `infra/postgres/init.sql` ve `infra/clickhouse/init.sql`.

---

## 📁 Dizin Yapısı

```text
buildpulse/
├── apps/
│   ├── api/                 # Fastify v5 REST API, Analiz Motoru, Güvenlik, Testler
│   └── web/                 # React 19 + Tailwind v4 + Apache ECharts Paneli & WF-04 Simülatörü
├── packages/
│   └── unity-sdk/           # Unity 6 LTS (6000.0+) C# UPM Telemetri SDK Paketi
├── infra/
│   ├── postgres/init.sql    # PostgreSQL 18.7 şeması
│   └── clickhouse/init.sql  # ClickHouse 26.8 LTS MergeTree + 90 gün TTL şeması
├── docs/
│   ├── UNITY_SDK_HIZLI_BASLANGIC.md
│   └── SINIF_SUNUM_SENARYOSU.md
└── docker-compose.yml
```
