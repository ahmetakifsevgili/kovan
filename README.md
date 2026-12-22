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

## Parçalar

| Parça | Görev | Durum |
|---|---|---|
| [zeroshot-kit](https://github.com/ahmetakifsevgili/zeroshot-kit) | Ajan seçimi, test kapısı, inceleme ve konsey | Ayrı repo |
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
