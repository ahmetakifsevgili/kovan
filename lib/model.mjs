import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calistir } from './ortak.mjs';

export function kotaOku(metin) {
  const kota = {};
  for (const satir of metin.split(/\r?\n/)) {
    const es = /^\s*([\w-]+):\s*5h=(N\/A|[\d.]+%)\s*\|\s*weekly=(N\/A|[\d.]+%).*?\|\s*status=(\w+)/.exec(satir);
    if (es) kota[es[1]] = { besSaat: parseFloat(es[2]), hafta: parseFloat(es[3]), durum: es[4] };
  }
  return kota;
}

export function jsonAyikla(metin) {
  const blok = /```(?:json)?\s*([\s\S]*?)```/.exec(metin)?.[1] ?? metin;
  const [bas, son] = [blok.indexOf('{'), blok.lastIndexOf('}')];
  if (bas < 0 || son < bas) throw new Error('Model JSON döndürmedi');
  return JSON.parse(blok.slice(bas, son + 1));
}

export function modelKur(ayar, { kos = calistir, windows = process.platform === 'win32' } = {}) {
  let kota;
  return async function sor(istem, dogrula) {
    if (ayar.kotaKomutu && !kota) {
      const sonuc = await kos(ayar.kotaKomutu, [], { kabuk: windows, sureMs: 180_000 });
      kota = kotaOku(sonuc.cikti);
    }
    const nedenler = [];
    for (const aday of ayar.dusunen) {
      const satir = kota?.[aday.kota];
      if (kota && satir?.durum !== 'OK') {
        nedenler.push(`${aday.ad}: kota ${satir?.durum ?? 'okunamadı'}`);
        continue;
      }
      // Boş klasör: düşünen model projeyi değil, yalnız ona verilen metni görür.
      const cwd = await mkdtemp(join(tmpdir(), 'kovan-'));
      try {
        const sonuc = await kos(aday.komut, aday.args, { girdi: istem, cwd, kabuk: windows, sureMs: 900_000 });
        if (sonuc.kod !== 0) throw new Error(sonuc.sureDoldu ? 'süre doldu' : sonuc.hata.trim().slice(-300) || `çıkış kodu ${sonuc.kod}`);
        return { model: aday.ad, atlanan: nedenler, veri: dogrula(jsonAyikla(sonuc.cikti)) };
      } catch (hata) {
        nedenler.push(`${aday.ad}: ${hata.message}`);
      } finally {
        await rm(cwd, { recursive: true, force: true }).catch(() => {});
      }
    }
    throw new Error(`Hiçbir model cevap veremedi. ${nedenler.join(' · ')}`);
  };
}
