#!/usr/bin/env node
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gun, oku } from '../lib/ortak.mjs';
import { istekEkle, yollar } from '../lib/kasa.mjs';
import { tur } from '../lib/tur.mjs';
import { beyinKur } from '../lib/beyin.mjs';
import { yoneticiKur } from '../lib/yonetici.mjs';
import { modelKur } from '../lib/model.mjs';
import { anahtarAl, servisBaslat, servisCalisiyorMu } from '../lib/sunucu.mjs';
import { agacKapat, baglantilariBul } from '../lib/agac.mjs';
import { readdir } from 'node:fs/promises';

const kullanim = `Kovan: kendi bilgisayarında çalışan yapay zekâ ekibin

  kovan basla                      Kovan'ı aç: yönetici sürekli çalışır, telefon paneli açılır.
                                   Pencere açık kaldıkça çalışır. Ctrl+C ile durur.
  kovan is <proje> "ne yapılsın"   İş ver. --kabul "bitti ölçütü"  --risk small|normal|critical
                                   --parcala: büyük işi sırayla yapılacak hikâyelere böl
  kovan durum                      İşler ve senden bekleyen kararlar
  kovan karar <kart> <seçim> [not] Kararı buradan ver (telefondaki kartla aynı)
  kovan tik                        Yöneticiyi bir kez çalıştır ve bitmesini bekle (servis kapalıyken)
  kovan beyin-kur                  Ortak beyni kur: AGENTS.md, CLAUDE.md, proje sayfaları
  kovan anahtar                    Telefon paneli bağlantısını yeniden göster
  kovan temizle                    Yarım kalmış çalışma kopyalarını bağlantılarını söküp güvenle kapat

  kovan gece | bak | yaz "..." | sabah   Gece turu (önceki sürümdeki gibi)`;

const [komut, ...kalan] = process.argv.slice(2);
const ayarYolu = process.env.KOVAN_CONFIG ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', 'kovan.config.json');

async function ayarOku() {
  const metin = await oku(ayarYolu);
  if (!metin) throw new Error(`Ayar dosyası yok: ${ayarYolu}. kovan.config.ornek.json dosyasını kovan.config.json olarak kopyalayıp düzenle.`);
  return JSON.parse(metin.replace(/^\uFEFF/, ''));
}

const yonetici = (ayar) => yoneticiKur(ayar, { sor: ayar.dusunen?.length ? modelKur(ayar) : null });

async function ana() {
  const komutlar = ['basla', 'is', 'durum', 'karar', 'tik', 'beyin-kur', 'anahtar', 'temizle', 'gece', 'bak', 'yaz', 'sabah'];
  if (!komutlar.includes(komut)) {
    console.log(kullanim);
    return komut && !['-h', '--help', 'yardim'].includes(komut) ? 2 : 0;
  }
  const ayar = await ayarOku();

  if (komut === 'basla') {
    await beyinKur(ayar);
    const servis = await servisBaslat(ayar);
    console.log('Kovan çalışıyor. Telefondan açmak için bağlantıyı Tailscale adresiyle kullan. Durdurmak için Ctrl+C.');
    let kapaniyor = false;
    const kapat = async () => {
      if (kapaniyor) return;
      kapaniyor = true;
      console.log('Kapanıyor, süren işlerin bitmesi bekleniyor…');
      await servis.dur();
      process.exit(0);
    };
    process.on('SIGINT', kapat);
    process.on('SIGTERM', kapat);
    return new Promise(() => {});
  }
  if (komut === 'is') {
    const { values, positionals } = parseArgs({ args: kalan, allowPositionals: true, options: { kabul: { type: 'string' }, risk: { type: 'string' }, baslik: { type: 'string' }, parcala: { type: 'boolean' } } });
    const [proje, ...tarif] = positionals;
    if (!ayar.projeler.some(({ ad }) => ad === proje)) throw new Error(`Proje bulunamadı: ${proje ?? '(boş)'}. Ayardaki projeler: ${ayar.projeler.map(({ ad }) => ad).join(', ')}`);
    const is = await yonetici(ayar).isEkle({ proje, tarif: tarif.join(' '), kabul: values.kabul, risk: values.risk, baslik: values.baslik, parcala: values.parcala });
    console.log(`Sıraya aldım: ${is.id}. ${await servisCalisiyorMu(ayar.durum) ? 'Kovan çalışıyor, birazdan başlar.' : 'Kovan kapalı: "kovan basla" ya da "kovan tik" ile başlat.'}`);
    return 0;
  }
  if (komut === 'durum') {
    const y = yonetici(ayar);
    const isler = await y.kuyruk.isler();
    const kartlar = (await y.kuyruk.kartlar()).filter(({ durum }) => durum === 'acik');
    console.log(await servisCalisiyorMu(ayar.durum) ? 'Kovan çalışıyor.' : 'Kovan kapalı.');
    for (const is of isler.filter(({ durum }) => !['birlesti', 'reddedildi', 'iptal', 'parcalandi'].includes(durum))) {
      console.log(`- [${is.durum}] ${is.proje}: ${is.baslik}${is.denemeler.length ? ` (${is.denemeler.length}. deneme: ${is.denemeler.at(-1).neden || 'geçti'})` : ''}`);
    }
    if (kartlar.length) {
      console.log('\nSenden bekleyen kararlar:');
      for (const kart of kartlar) console.log(`- ${kart.id}  ${kart.baslik}  [${kart.secenekler.map(({ id }) => id).join(' / ')}]`);
    }
    return 0;
  }
  if (komut === 'karar') {
    const [kartId, secim, ...not] = kalan;
    const kart = await yonetici(ayar).kartCevapla(kartId, secim, not.join(' '));
    console.log(kart.cevap.sonuc);
    return 0;
  }
  if (komut === 'tik') {
    if (await servisCalisiyorMu(ayar.durum)) throw new Error('Kovan zaten çalışıyor; işleri o yürütüyor.');
    const { baslatilan, bitis } = await yonetici(ayar).tik();
    console.log(baslatilan ? `${baslatilan} iş başladı, bitmesini bekliyorum…` : 'Başlatılacak iş yok.');
    await bitis;
    return 0;
  }
  if (komut === 'beyin-kur') {
    const yazilan = await beyinKur(ayar);
    console.log(yazilan.length ? `Yazıldı:\n${yazilan.join('\n')}` : 'Ortak beyin zaten kurulu.');
    return 0;
  }
  if (komut === 'anahtar') {
    const anahtar = await anahtarAl(ayar.durum);
    for (const { host, port } of ayar.yonetici?.dinle ?? [{ host: '127.0.0.1', port: 7420 }]) console.log(`http://${host}:${port}/#anahtar=${anahtar}`);
    return 0;
  }
  if (komut === 'temizle') {
    if (await servisCalisiyorMu(ayar.durum)) throw new Error('Önce Kovan\'ı kapat; çalışan bir işin kopyası silinmesin.');
    const kok = join(ayar.durum, 'agaclar');
    const adlar = await readdir(kok).catch(() => []);
    const y = yonetici(ayar);
    const isler = await y.kuyruk.isler();
    for (const ad of adlar) {
      const is = isler.find(({ id }) => ad.startsWith(id));
      const proje = ayar.projeler.find(({ ad: projeAd }) => projeAd === is?.proje);
      const klasor = join(kok, ad);
      if (!proje) { console.log(`Atlandı (projesi bilinmiyor): ${klasor}. Bağlantılar: ${(await baglantilariBul(klasor)).length}`); continue; }
      const { kaldirilan } = await agacKapat({ depo: proje.yol, klasor });
      console.log(`Kapatıldı: ${klasor}${kaldirilan.length ? ` (sökülen bağlantılar: ${kaldirilan.join(', ')})` : ''}`);
    }
    return 0;
  }
  if (komut === 'yaz') {
    if (!kalan.join(' ').trim()) throw new Error('Ne istediğini tırnak içinde yaz.');
    await istekEkle(ayar, kalan.join(' '));
    console.log('Yazdım, sıradaki turda ilk buna bakacağım.');
  } else if (komut === 'sabah') {
    console.log(await oku(yollar(ayar).sabah(gun()), 'Bugün için mesaj yok.'));
  } else {
    const sonuc = await tur(ayar, { isVar: komut === 'gece' });
    for (const satir of sonuc.modeller ?? []) console.error(satir);
    console.log(sonuc.sessiz ? 'Yeni bir şey yok.' : sonuc.mesaj);
  }
  return 0;
}

ana().then((kod) => { if (kod !== undefined) process.exitCode = kod; }, (hata) => {
  console.error(`kovan: ${hata.message}`);
  process.exitCode = 1;
});
