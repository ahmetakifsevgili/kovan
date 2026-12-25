import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { oku, yaz } from './ortak.mjs';

// İşler ve karar kartları ayrı JSON dosyalarında durur: Zoe'nin görev kaydı ve Antfarm'ın koşu durumu
// gibi, ama sunucu ya da veritabanı gerektirmez. Her kayıt kendi dosyasında olduğu için çalışan
// yönetici ile aynı anda açılan `kovan is` komutu birbirinin yazdığını ezmez.

export const IS_DURUMLARI = ['bekliyor', 'calisiyor', 'karar', 'birlesti', 'takildi', 'reddedildi', 'iptal', 'parcalandi'];

const yeniId = (on) => `${on}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

export function kuyruk(durumKlasoru) {
  const isKlasoru = join(durumKlasoru, 'isler');
  const kartKlasoru = join(durumKlasoru, 'kartlar');
  const kilitler = new Map();
  // Aynı süreçte aynı kayda art arda yazılırsa sıra korunur.
  const sirala = (id, is) => {
    const onceki = kilitler.get(id) ?? Promise.resolve();
    const sonraki = onceki.then(is, is);
    kilitler.set(id, sonraki.catch(() => {}));
    return sonraki;
  };

  async function hepsi(klasor) {
    const adlar = await readdir(klasor).catch((hata) => (hata.code === 'ENOENT' ? [] : Promise.reject(hata)));
    const kayitlar = [];
    for (const ad of adlar.filter((dosya) => dosya.endsWith('.json'))) {
      try { kayitlar.push(JSON.parse(await oku(join(klasor, ad)))); } catch { /* yarım yazılmış dosya: sonraki okumada gelir */ }
    }
    return kayitlar.sort((a, b) => a.olusturma.localeCompare(b.olusturma));
  }

  const isYolu = (id) => join(isKlasoru, `${id}.json`);
  const kartYolu = (id) => join(kartKlasoru, `${id}.json`);
  const kimlikDogru = (id) => /^[a-z]+-[a-z0-9]+-[a-f0-9]{6}$/.test(id);

  return {
    async isEkle({ proje, baslik, tarif, kabul = '', risk = 'normal', kaynak = 'sahip', notlar = [] }) {
      if (![proje, tarif].every((deger) => typeof deger === 'string' && deger.trim())) throw new Error('İş için proje ve tarif gerekli.');
      const is = {
        id: yeniId('is'), proje, baslik: (baslik || tarif).replace(/\s+/g, ' ').trim().slice(0, 90), tarif: tarif.trim(), kabul: kabul.trim(),
        risk: ['small', 'normal', 'critical'].includes(risk) ? risk : 'normal', kaynak, durum: 'bekliyor', denemeler: [], notlar,
        olusturma: new Date().toISOString(),
      };
      await yaz(isYolu(is.id), JSON.stringify(is, null, 2));
      return is;
    },
    isler: () => hepsi(isKlasoru),
    async is(id) {
      if (!kimlikDogru(id)) return null;
      const metin = await oku(isYolu(id));
      return metin ? JSON.parse(metin) : null;
    },
    isGuncelle(id, degistir) {
      return sirala(id, async () => {
        const metin = await oku(isYolu(id));
        if (!metin) throw new Error(`İş yok: ${id}`);
        const is = JSON.parse(metin);
        await degistir(is);
        is.guncelleme = new Date().toISOString();
        await yaz(isYolu(id), JSON.stringify(is, null, 2));
        return is;
      });
    },
    async kartEkle({ tur, baslik, metin = '', secenekler, isId = null, veri = {} }) {
      const kart = { id: yeniId('kart'), tur, baslik, metin, secenekler, isId, veri, durum: 'acik', olusturma: new Date().toISOString() };
      await yaz(kartYolu(kart.id), JSON.stringify(kart, null, 2));
      return kart;
    },
    kartlar: () => hepsi(kartKlasoru),
    async kart(id) {
      if (!kimlikDogru(id)) return null;
      const metin = await oku(kartYolu(id));
      return metin ? JSON.parse(metin) : null;
    },
    kartGuncelle(id, degistir) {
      return sirala(id, async () => {
        const metin = await oku(kartYolu(id));
        if (!metin) throw new Error(`Kart yok: ${id}`);
        const kart = JSON.parse(metin);
        await degistir(kart);
        await yaz(kartYolu(id), JSON.stringify(kart, null, 2));
        return kart;
      });
    },
  };
}
