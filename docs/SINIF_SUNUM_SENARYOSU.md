# BuildPulse — BMT-315 Sınıf İçi Canlı Demo Senaryosu (7 Dakika)

Bu akış, 4 kişilik ekibin çalışan prototipi derste kesintisiz sergilemesi için hazırlanmıştır.

1. **Giriş ve Problem (1 dk — Recep):**
   - `http://127.0.0.1:5173` ekranında **"Tek Tıkla Demo Stüdyo Girişi"** düğmesine tıklayın.
   - Üst KPI kartlarında **52.800+ satır** verinin **`< 1,8 sn` (`BÖ-01`)** içinde sorgulandığını gösterin.

2. **Optimizasyon Öncelik Listesi & ECharts Grafikleri (2 dk — M. Musawer):**
   - `Level_03_NeonMarket` (`HP-LOW`) satırının #1 Kritik olarak çıktığını gösterin.
   - Sol alt Apache ECharts grafiğinde **gri 60 sn Warm-Up (hariç)** bölgesini, kararlı durum **OLS regresyon doğrusunu (`>%15/10 dk`)** ve **Sentry OOM çökme noktasını** işaret edin.
   - `Level_02_ShortCutscene` satırının `< 120 sn` nedeniyle **"Yetersiz Oturum Süresi (< 2 dk)"** olarak yanlış pozitiften korunduğunu vurgulayın.
   - **CSV İndir** ile rapor dışa aktarımını gösterin.

3. **Canlı Unity 6 SDK Simülatörü — WF-04 (2 dk — Ömer Faruk):**
   - Sağ üstteki **"Canlı SDK Simülatörü (WF-04)"** çekmecesini açın.
   - Önce **Opt-In** vermeden **`F8`** basıp KVKK korumasının gönderimi engellediğini gösterin.
   - **Kabul Et (Opt-In)** seçin, **`F8`** basarak sol üstteki 2 sn yarı saydam bilgi şeridini gösterin ve **Bellek Sızıntısı Dalgası** + **Sentry OOM Çökme** tetikleyip arka plandaki grafiğin canlı güncellenmesini izletin.

4. **Donanım Eşleştirme, Eşik Kuralları & Güvenlik (2 dk — Enes Özcan):**
   - **2. Donanım Profilleri** sekmesinde `VRAM = -1` girip **Graceful Fallback** davranışını çalıştırın.
   - **5. Dış Entegrasyonlar** sekmesinde Discord Webhook alanına `https://127.0.0.1/api/webhooks/x` yazıp **SSRF engeli** Türkçe hata mesajını ve maskeli AES-256-GCM görünümünü gösterin.
   - Terminalde `npm.cmd test` çıktısını (BÖ-01, BÖ-03, BÖ-05 10/10 ve güvenlik testleri) özetleyerek sunumu tamamlayın.
