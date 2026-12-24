#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gun, oku } from '../lib/ortak.mjs';
import { istekEkle, yollar } from '../lib/kasa.mjs';
import { tur } from '../lib/tur.mjs';

const kullanim = `Kovan

  kovan gece          günden öğren, işi bul, yaptır, sabah mesajını yaz
  kovan bak           aynısı, ama iş yaptırmadan: yalnız harita, dersler ve sıradaki iş
  kovan yaz "..."     istek ya da cevap bırak, sıradaki turda ilk o okunur
  kovan sabah         bugünün mesajını göster`;

const [komut, ...kalan] = process.argv.slice(2);
const ayarYolu = process.env.KOVAN_CONFIG ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', 'kovan.config.json');

async function ana() {
  if (!['gece', 'bak', 'yaz', 'sabah'].includes(komut)) {
    console.log(kullanim);
    return komut ? 2 : 0;
  }
  const metin = await oku(ayarYolu);
  if (!metin) throw new Error(`Ayar dosyası yok: ${ayarYolu}. kovan.config.ornek.json dosyasını kopyalayıp düzenle.`);
  const ayar = JSON.parse(metin);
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

ana().then((kod) => { process.exitCode = kod; }, (hata) => {
  console.error(`kovan: ${hata.message}`);
  process.exitCode = 1;
});
