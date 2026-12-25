import { join } from 'node:path';
import { benzer, gun, oku, ozet, yaz } from './ortak.mjs';

const BAS = '<!-- kovan:bas -->';
const SON = '<!-- kovan:son -->';
const dersDeseni = /^- (.*?) <!-- ders:(\w+) proje:(.*?) son:(\d{4}-\d{2}-\d{2}) -->$/;

export const yollar = (ayar) => {
  const kok = join(ayar.kasa, ayar.klasor);
  return {
    harita: join(kok, 'Şu an.md'), dersler: join(kok, 'Dersler.md'), arsiv: join(kok, 'Dersler arşivi.md'),
    istekler: join(kok, 'İstekler.md'), sabah: (tarih) => join(kok, 'Sabah', `${tarih}.md`),
  };
};

// Sahibin işaretlerin dışına yazdığı her şey olduğu gibi kalır.
export function blokYaz(eski, icerik, baslik) {
  const blok = `${BAS}\n${icerik.replaceAll('<!-- kovan:', '<!-- ')}\n${SON}`;
  const [bas, son] = [eski.indexOf(BAS), eski.indexOf(SON)];
  if (bas >= 0 && son > bas) return eski.slice(0, bas) + blok + eski.slice(son + SON.length);
  return `${eski.trim() ? `${eski.trimEnd()}\n\n` : `# ${baslik}\n\n`}${blok}\n`;
}

export function dersOku(metin) {
  return metin.split(/\r?\n/).map((satir) => dersDeseni.exec(satir)).filter(Boolean)
    .map(([, yazi, id, proje, son]) => ({ yazi, id, proje, son }));
}

const dersSatiri = ({ yazi, id, proje, son }) => `- ${yazi} <!-- ders:${id} proje:${proje} son:${son} -->`;
const tekSatir = (yazi) => yazi.replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim();

export async function dersleriGuncelle(ayar, yeniler, kullanilan, simdi) {
  const yol = yollar(ayar);
  const bugun = gun(simdi);
  const sinirGun = gun(new Date(+simdi - 30 * 86_400_000));
  const eskiMetin = await oku(yol.dersler);
  const dersler = dersOku(eskiMetin).map((ders) => (kullanilan.includes(ders.id) ? { ...ders, son: bugun } : ders));
  const eklenen = [];
  for (const { ders, proje } of yeniler) {
    const yazi = tekSatir(ders);
    const ayni = dersler.find((eski) => benzer(eski.yazi, yazi, 0.75));
    if (ayni) ayni.son = bugun;
    else {
      const kayit = { yazi, id: ozet(yazi).slice(0, 8), proje: tekSatir(proje) || 'genel', son: bugun };
      dersler.push(kayit);
      eklenen.push(kayit);
    }
  }
  const kalan = dersler.filter(({ son }) => son >= sinirGun);
  const giden = dersler.filter(({ son }) => son < sinirGun);
  if (giden.length) await yaz(yol.arsiv, `${(await oku(yol.arsiv, '# Dersler arşivi\n')).trimEnd()}\n${giden.map(dersSatiri).join('\n')}\n`);
  if (kalan.length || eskiMetin) await yaz(yol.dersler, blokYaz(eskiMetin, kalan.map(dersSatiri).join('\n'), 'Dersler'));
  return { dersler: kalan, eklenen };
}

export async function istekleriOku(ayar) {
  const metin = await oku(yollar(ayar).istekler);
  return metin.split(/\r?\n/).map((satir) => /^- \[ \] (.+)$/.exec(satir)?.[1].trim()).filter(Boolean);
}

export async function istekEkle(ayar, istek) {
  const yol = yollar(ayar).istekler;
  await yaz(yol, `${(await oku(yol, '# İstekler\n')).trimEnd()}\n- [ ] ${tekSatir(istek)}\n`);
}

export async function istekKapat(ayar, istek) {
  const yol = yollar(ayar).istekler;
  await yaz(yol, (await oku(yol)).split('\n').map((satir) => (satir.trimEnd() === `- [ ] ${istek}` ? `- [x] ${istek}` : satir)).join('\n'));
}
