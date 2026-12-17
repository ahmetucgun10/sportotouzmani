# ⚽ SportAgent AI — Çoklu Ajan Spor Analiz Platformu

Yapay zeka destekli **12 ajanlık** bir hat; gerçek bahis oranlarını ve lig istatistiklerini API'lerden çeker,
interneti tarar, **Dixon-Coles Poisson modeliyle kodla olasılık hesaplar** ve kalibre edilmiş bir tahmin üretir.

> 🌐 `OPENAI_API_KEY` ve `TAVILY_API_KEY` **zorunludur**. `ODDS_API_KEY` ve `API_FOOTBALL_KEY` opsiyoneldir
> ama isabeti belirgin şekilde artırır (yoksa oranlar ve istatistikler web metninden okunur).

---

## 🤖 Ajan Hattı (v4 — Veri Motoru)

| Aşama | Ajan | Görevi |
|-------|------|--------|
| 0 | 📡 Veri Merkezi (kod) | The Odds API'den 1X2 + 2.5 Alt/Üst oranları (Pinnacle ya da büro medyanı); API-Football'dan puan durumu, iç/dış saha gol ortalamaları, form, H2H, resmi eksik listesi, hakem |
| 1 | 🏥 Kadro & Sakatlık (x2) | Eksikler (ilk 11 mi?), kilit oyuncu formu, muhtemel 11, kadro derinliği |
| 1 | 📊 Form & İstatistik (x2) | Son form + rakip zorluğu, iç/dış saha karnesi, xG / şans, performans notu |
| 1 | 📰 Haber & Nabız (x2) | Son 5 günün gelişmeleri, teknik heyet/yönetim, taraftar psikolojisi |
| 1 | 🧩 Taktik Eşleşme | Sistemler, kritik eşleşmeler, duran toplar, hakem |
| 1 | 🧭 Maç Bağlamı | Motivasyon, fikstür yorgunluğu/rotasyon, H2H, hava, lig taban oranı |
| 1 | 📉 Piyasa & Maç Günü | Oranlar ve oran hareketleri, açıklanan kadrolar, son dakika |
| 2 | 🧨 Sürpriz Motoru | Piyasa sürpriz olasılığı + kanıtlı sinyaller, doğrulanmış sonuçlardan öğrenen ağırlıklar |
| 2 | ⚖️ Risk & Sürpriz Denetçisi | Favori tuzağı, sürpriz senaryosu, veri çelişkileri (eski Şeytanın Avukatı + Sürpriz Avcısı) |
| 3 | 📐 Kantitatif Model (kod) | λ = piyasa oranlarından ters çözüm (%60) + iç/dış saha hücum/savunma gücü (%40), kanıtlı eksik/yorgunluk düzeltmesi, Dixon-Coles skor matrisi → 1X2, Ü/A, KG, olası skorlar, value |
| 4 | 🎯 Tahmin Komutanı | Güçlü model (`OPENAI_COMMANDER_MODEL`, varsayılan `gpt-4.1`; hata olursa `gpt-4o-mini`). Modeli çapa alır, ancak somut yeni kanıtla sapar |
| 5 | ✅ Karar & Kalibrasyon (kod) | Model + Komutan + taban oran harmanı, ölçülebilir tahmin, sürpriz kararı |

Analiz başına yaklaşık **10 web araması + 13 yapay zeka çağrısı** (v3: ~31 arama + ~37 çağrı).

---

## 🚀 Vercel'e Deploy

1. **Vercel'de projeyi GitHub deposundan içe aktarın** (Add New → Project → `sportotouzmani`).
   Next.js otomatik algılanır; Build Command `npm run build`, Root Directory depo kökü (`./`).
2. **Ortam değişkenlerini ekleyin** (Project Settings → Environment Variables):
   | Değişken | Açıklama | Gerekli mi? |
   |----------|----------|-------------|
   | `OPENAI_API_KEY` | AI analizleri için | ✅ Zorunlu |
   | `TAVILY_API_KEY` | Gerçek internet araştırması için | ✅ Zorunlu |
   | `ODDS_API_KEY` | Gerçek bahis oranları (The Odds API) | ⭐ Önerilir |
   | `API_FOOTBALL_KEY` | Puan durumu, iç/dış saha istatistikleri, sakatlık (API-Football) | ⭐ Önerilir |
   | `OPENAI_COMMANDER_MODEL` | Tahmin Komutanı modeli (varsayılan `gpt-4.1`) | ⬜ Opsiyonel |
   | `DATABASE_URL` | Analiz geçmişini kaydetmek için (Neon/Supabase) | ⬜ Opsiyonel |
3. Değişkenlerden sonra **Deployments → Redeploy** ile yeniden yayınlayın.

Notlar:
* Analiz uç noktası (`/api/analyze`) `maxDuration = 300` saniye kullanır; Vercel Pro planında desteklenir
  (Hobby planında üst sınır daha düşüktür ve uzun analizler yarıda kesilebilir).
* `DATABASE_URL` tanımlıysa tablolar ilk istekte otomatik oluşturulur; ayrı bir migration adımı gerekmez.
* Vercel Marketplace'ten Neon eklerseniz `DATABASE_URL` otomatik tanımlanır.

---

## 🔑 API Anahtarları Nereden Alınır?

| Servis | Link | Ücretsiz? |
|--------|------|-----------|
| OpenAI | https://platform.openai.com/api-keys | Kullandıkça öde |
| Tavily | https://app.tavily.com | ✅ Ücretsiz katman |
| The Odds API | https://the-odds-api.com | ✅ Ayda 500 kredi (analiz başına 2) |
| API-Football | https://dashboard.api-football.com | ✅ Günde 100 istek (analiz başına ~8; ücretsiz planda güncel sezon kısıtlı olabilir) |
| Neon (PostgreSQL) | https://neon.tech | ✅ Ücretsiz |
| Supabase (PostgreSQL) | https://supabase.com | ✅ Ücretsiz |

> **Not:** `OPENAI_API_KEY` ve `TAVILY_API_KEY` **zorunludur** — bunlar olmadan analiz başlatılamaz
> (arayüzde "Kurulum Gerekli" uyarısı gösterilir).

---

## 🗄️ Veritabanı (Opsiyonel)

Analiz geçmişini saklamak isterseniz bir bulut PostgreSQL bağlayın:

1. [Neon](https://neon.tech) veya [Supabase](https://supabase.com)'de ücretsiz bir veritabanı açın.
2. Bağlantı dizesini (connection string) kopyalayın.
3. Vercel'de `DATABASE_URL` ortam değişkenine yapıştırın. Tablolar ilk istekte otomatik oluşturulur.

`DATABASE_URL` yoksa uygulama **"veritabanısız mod"** ile çalışır: analizler üretilir ama kaydedilmez.

---

## 💻 Yerel Geliştirme

```bash
npm install
cp .env.example .env      # değerleri doldurun (opsiyonel)
npm run dev               # http://localhost:3000
```

Production build test:
```bash
npm run build
npm run start
```

---

## 🛠️ Teknoloji Stack

- **Framework:** Next.js 16 (App Router) + React 19
- **Stil:** Tailwind CSS
- **AI:** OpenAI (GPT-4o-mini)
- **Web Araştırma:** Tavily API
- **Veritabanı:** PostgreSQL + Drizzle ORM (opsiyonel)
- **Deploy:** Vercel
- **Streaming:** Server-Sent Events (SSE) ile canlı ajan takibi

---

## ⚠️ Yasal Uyarı

Bu platform yalnızca bilgi ve eğlence amaçlıdır. Üretilen tahminler **bahis tavsiyesi değildir**.
Kararlarınızdan siz sorumlusunuz.
