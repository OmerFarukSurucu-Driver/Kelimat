# KELİMAT (كلمات)

**Arapça–Türkçe kelime, mazi/kök/harf-i cer tahlili, etkileşimli kelime ağı ve aralıklı tekrar çalışma uygulaması.**

Zürih Swiss Modernizmi ile klasik Arapça sözlük tipografisini (`Amiri` + `Space Grotesk` + `IBM Plex Sans`) birleştiren, hem **Web / PWA** hem de **Android (Capacitor)** olarak çalışan yerel-öncelikli çalışma aracı.

## Özellikler

- **Günlük Arşiv & Takvim Kuşbakışı:** 5 haftalık (35 gün) dengeli günlük akış, gün başına ilk 3 kayıt + aşağı okla genişletme ve kelime yoğunluğuna göre Elektrik Mavisi opaklık haritalı takvim görünümü.
- **Sözlükbilim & YZ Analizi:** Girilen herhangi bir çekimi (muzari, emir, masdar) 3. tekil eril harekeli **Mazi** esasına göre normalleştirir; Arapça kök (`جذر`), tam çekim ve harf-i cer kullanım anlamlarını çıkarır.
- **Etkileşimli Kelime Ağı:** Kök, eş anlam, zıt anlam ve harf-i cer ilişkilerini tam ekran Swiss kart yerleşimiyle görselleştirir.
- **Bağlam & Örnek Cümleler:** Her kelime için güncel basın ve edebiyat üslubunda harekeli Fusha örnek cümleler üretir; manuel eklenen makale bağlantılarında hedef kelimeyi sayfada otomatik işaretler.
- **Aralıklı Tekrar (Kelimat SRS):** Bağlam ipuçlu (cloze) çift yönlü tekrar oturumları (`AR → TR`, `TR → AR`), sakin tekrar daveti, görsel ve ses desteği.
- **Kişisel Medya & Yerel Depolama:** Tüm veriler tarayıcı/cihaz içindeki IndexedDB'de saklanır; JSON dışa/içe aktarma ile tam yedeklenebilir.

## Kurulum ve Çalıştırma

**Gereksinimler:** Node.js 20+ (Android derlemesi için Capacitor 7 uyumlu Node 20/21/22).

```bash
npm install
npm run dev
```

Uygulama varsayılan olarak `http://localhost:5173` adresinde açılır.

### Gemini API Anahtarı (İsteğe Bağlı)

- Uygulama, anahtar olmadan da yerel analiz ve canlı basın gövdesi çekimiyle çalışır.
- Tam YZ morfoloji, harf-i cer anlamları ve edebi/diyalog bağlamları için **Ayarlar (⚙)** menüsünden kendi ücretsiz [Google AI Studio](https://aistudio.google.com/apikey) API anahtarınızı girebilirsiniz.
- API anahtarları **yalnızca kendi tarayıcınızda (`localStorage`)** tutulur; hiçbir zaman Git deposuna kaydedilmez. Günlük 100 kelimelik kota koruması etkindir.

### Üretim Derlemesi & Android (Capacitor)

```bash
npm run build
npm run mobile:sync
npm run mobile:android
```

## Teknoloji Yığını

- **Frontend:** React 19, TypeScript (strict), Vite 6, Tailwind CSS v4, Lucide Icons
- **Depolama:** IndexedDB (yerel çevrimdışı veritabanı), PWA Service Worker
- **Mobil:** Capacitor 7 (`@capacitor/app`, `@capacitor/status-bar`)
- **Görseller:** Örnek isim kartlarındaki fotoğraflar Wikimedia Commons açık lisansları (CC0 / CC BY-SA) kapsamındadır.
