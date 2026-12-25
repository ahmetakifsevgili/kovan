# 🐝 Kovan

Kod yazan yapay zekâ ajanlarını tek yerden yöneten kişisel ajan sistemi. Claude, Codex ve Gemini
tabanlı ajanlar aynı işte farklı roller alır, sistem de işin gerçekten bittiğini denetler.

## Hangi sorunu çözüyor?

Birden çok ajanla çalışınca üç şey zorlaşıyor: hangi işi hangi ajanın yapacağı, "bitti" denen işin
gerçekten bitip bitmediği ve onay bekleyen işlerin takibi. Kovan bu üçünü kurala bağlar.

## Nasıl çalışır?

1. **Görev verilir.** İsteğe bağlı olarak bir bitti ölçütü tanımlanır, örneğin geçmesi gereken testler.
2. **Ajanlar seçilir.** Yazan ve inceleyen ajan, riske ve kalan kotaya göre belirlenir. İkisi farklı model ailesindendir.
3. **Test kapısı çalışır.** Ölçütü geçmeyen görev tamamlanmış sayılmaz. Onaydan sonra dosyalar değişirse kanıt geçersiz olur.
4. **Anlaşmazlık çözülür.** Hata tekrarlanırsa ya da testlerle inceleme çelişirse birden çok modelin görüşü alınır.

## Tek komutla Kovan

```
npm link            # bir kez: "kovan" komutu her yerden çalışır
kovan basla         # yönetici sürekli çalışır, telefon paneli açılır
```

Kovan açıkken Claude Code'u ya da Codex'i kendin açmazsın. İşi ver, gerisini yönetici yapar:

1. **İş sıraya girer.** `kovan is Kadrom "ilan listesinde şehir filtresi"` ya da telefondaki panelden.
   Büyük işte `--parcala`: planlayıcı işi sırayla yapılacak küçük hikâyelere böler (Antfarm gibi).
2. **Ayrı kopyada yazılır.** Her deneme kendi git çalışma kopyasında ve dalında. Canlı projeye dokunulmaz.
3. **Bitti tanımı.** Projenin test komutu geçmeli, sonra yazandan farklı aileden bir model incelemeli.
4. **Olmazsa aynı istemle tekrarlanmaz.** Neden, inceleme notları ve sahibin notu bir sonraki denemeye
   eklenir, başka bir yazar seçilir (Zoe'nin Ralph döngüsü v2). Hak biterse kart olarak sana gelir.
5. **Sana yalnız karar gelir.** Telefonda "Birleştir / Düzelt / Reddet". Ders eklemek gibi küçük
   kararları, iki farklı model aynı fikirdeyse konsey kendisi verir.
6. **Boşta token harcamaz.** Takip turu modelsizdir; model yalnız iş varken çalışır. Günlük deneme
   sınırı dolunca yeni iş başlamaz, sana haber verir.
7. **Ortak beyin.** Obsidian kasasında `AGENTS.md` yazma sözleşmesi, proje sayfalarında yenilenen durum
   bölgesi ve yalnız eklenen günlük, `Bağlam haritası.md`. avenoxbeyin kuruluysa `Last-Session.md` ve
   `Threads.md` de işçinin bağlamına girer. Kasada avenoxbeyin 3 (`beyin.py`) varsa işle ilgili notlar onun
   yerel indeksinden kaynaklı kayıtlar olarak gelir, birleşen her iş için de kasaya bir iş makbuzu yazılır
   (`beyin.py recap` ile görünür). Yoksa Kovan kasada kendi düz aramasını yapar.
8. **Kanıt.** Projede `"kanit"` komutu tanımlıysa (örneğin ekran görüntüsü alan bir Playwright betiği), test
   geçtikten sonra çalışır ve `KOVAN_KANIT` klasörüne bıraktığı resim, video ya da raporlar birleştirme
   kartında görünür. Arayüz işini karta bakıp onaylarsın (Ryan Carson'ın Untangle'daki video kanıtı gibi).
9. **Çakışma.** Birleştir dediğinde ana dal o arada değişmiş ve dal çakışıyorsa iş takılmaz; Kovan işi
   güncel ana dalın üzerinde yeniden yapar ve sana yeni bir kart açar. Ana dalda yarım bir birleştirme kalmaz.

Telefon: en iyisi Tailscale'in HTTPS'i. Panel yalnız `127.0.0.1:7420` dinlesin, bilgisayarda bir kez
`tailscale serve --bg 7420` çalıştır; panel `https://<bilgisayar>.<tailnet>.ts.net/` adresinde, yalnız senin
cihazlarına açılır. HTTPS olunca telefonda "Ana ekrana ekle", çevrimdışı kabuk ve sesle iş verme de çalışır
(tarayıcılar bunları düz http'de kapatır). Bağlantının sonuna `kovan anahtar` çıktısındaki `#anahtar=...`
kısmını ekleyip bir kez aç. Panel anahtarsız hiçbir veri vermez. `0.0.0.0` ile her ağa açmak önerilmez.

Panelde dört sekme var: **Kararlar** (bekleyen kartlar), **İşler** (Antfarm gibi sütunlu pano: sırada,
çalışıyor, kararında, bitti), **Gözlem** (Zoe'nin gözlem panosu gibi: son 24 saat deneme ve başarı,
işçi başına başarı oranı ve süre, en sık olmama nedenleri) ve **Yeni iş** (yaz ya da mikrofona söyle).

### Hermes ile (telefon uygulaması, Telegram, sesli komut)

Hermes Agent kullanıyorsan Kovan'ı ona bağlayabilirsin: `skills/kovan` klasörünü `~/.hermes/skills/kovan`
olarak kopyala, `~/.hermes/.env` dosyasına `KOVAN_ADRES` ve `KOVAN_ANAHTAR` (`kovan anahtar` çıktısı) yaz.
Hermes iş verir, durumu söyler ve kartları senin açık sözünle cevaplar; kodu yine Kovan'ın Claude Code ve
Codex işçileri yazar. Zamanlanmış kontrolde Hermes yalnız okur ve haber verir.

| Komut | Ne yapar |
|---|---|
| `kovan basla` | Yönetici + panel + gece turu |
| `kovan is <proje> "..."` | İş ver (`--kabul`, `--risk`, `--parcala`) |
| `kovan durum` | İşler ve bekleyen kararlar |
| `kovan karar <kart> <seçim> [not]` | Kararı komut satırından ver |
| `kovan tik` | Servis kapalıyken bir tur çalıştır |
| `kovan beyin-kur` | AGENTS.md, CLAUDE.md ve proje sayfalarını kur |
| `kovan temizle` | Yarım kalan çalışma kopyalarını bağlantılarını söküp kapat |

## Gece turu

Sen uyurken Kovan projelerine bakar, tek bir iş yapar ve sabaha tek mesaj bırakır:

1. **Günden öğrenir.** Son oturumlardaki düzeltmelerini kısa derslere çevirir. 30 gün işe yaramayan ders arşive gider.
2. **Haritayı yeniler.** Her projenin durumunu ortak Obsidian kasasındaki `Kovan/Şu an.md` sayfasına yazar. Elle yazdıkların korunur.
3. **İşi bulur ve yaptırır.** Önce senin isteklerine, sonra projelerdeki gerçek sorunlara bakar. `zeroshot-kit` işi yazar, test eder ve başka bir modele inceletir.
4. **Sabah mesajını yazar.** Biten iş, en fazla üç soru ve öğrendikleri. Sonuç ayrı bir daldadır. Ana dala birleştirmez, uzağa göndermez.

Disk ya da bellek azsa iş başlamaz, mesajda nedeni yazar. Testi geçemeyen kod `kovan-yarim/...` dalında, onaysız olarak saklanır.

Kurulum: Node 22 ya da üstü yeter, bağımlılık yoktur. `kovan.config.ornek.json` dosyasını `kovan.config.json` olarak kopyalayıp yolları düzenle.

```
node bin/kovan.mjs bak          # iş yaptırmadan dene, sabah mesajı yazmaz
node bin/kovan.mjs gece         # tam tur
node bin/kovan.mjs yaz "..."    # istek ya da cevap bırak
node bin/kovan.mjs sabah        # bugünün mesajı
npm test
```

Ders çıkarmak için oturum metinlerin, bilinen anahtar biçimleri, e-posta ve telefonlar gizlendikten sonra, ayardaki `dusunen` modeline gönderilir. Bunu istemezsen `oturumlar` alanını boş bırak.

## Parçalar

| Parça | Görev | Durum |
|---|---|---|
| [zeroshot-kit](https://github.com/ahmetakifsevgili/zeroshot-kit) | Ajan seçimi, test kapısı, inceleme ve konsey | Ayrı repo |
| Gece turu | Öğrenme, iş bulma, sabah mesajı | Bu repoda, ilk sürüm |
| Masaüstü uygulaması | Ajanları ve görevleri tek ekranda yönetmek | [Orca](https://github.com/stablyai/orca) üzerine kuruluyor, ana dala henüz alınmadı: [#1](https://github.com/ahmetakifsevgili/kovan/pull/1), [#2](https://github.com/ahmetakifsevgili/kovan/pull/2) |

## Ne bana ait, ne dışarıdan?

- **Benim eklediklerim:** `zeroshot-kit` ve masaüstü uygulamasındaki bitti ölçütü denetimi. Yapay zekâ destekli geliştirmeyle hazırladım.
- **Açık kaynak:** Masaüstü uygulamasının gövdesi Orca (MIT), ajanları çalıştıran motor [Zeroshot](https://github.com/the-open-engine/zeroshot).

## Neden Kovan?

| Kovanda | Kovan'da |
|---|---|
| 🐝 Arılar | Ajanlar |
| 🍯 Bal | Projeler ve çıktılar |
| 👑 Kraliçe arı | Kullanıcı |
| 🏠 Kovan | Ajanları yöneten ve işleri takip eden sistem |

## Durum

Erken aşama, kişisel kullanım için geliştiriliyor.

## Lisans

[MIT](LICENSE)
