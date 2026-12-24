import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { git, oku, ozet, sirGizle } from './ortak.mjs';

export function acikNoktalar(metin) {
  const bolum = /^## Açık noktalar\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(metin)?.[1].trim() ?? '';
  return /^[-*]?\s*yok\.?$/i.test(bolum) ? '' : bolum;
}

async function kasaNotlari(kasa, ad, sonra) {
  const kok = join(kasa, 'Runs');
  const adlar = await readdir(kok, { recursive: true }).catch(() => []);
  const bulunan = [];
  for (const yol of adlar) {
    if (!yol.endsWith('.md') || /[\\/]briefs[\\/]/.test(yol) || !yol.toLocaleLowerCase('tr').includes(ad.toLocaleLowerCase('tr'))) continue;
    const bilgi = await stat(join(kok, yol));
    if (bilgi.mtimeMs <= sonra) continue;
    const acik = acikNoktalar(await oku(join(kok, yol)));
    if (acik) bulunan.push({ yol, zaman: bilgi.mtimeMs, acik: acik.slice(0, 1200) });
  }
  return bulunan.sort((a, b) => b.zaman - a.zaman).slice(0, 12);
}

async function isaretOku(proje, isaret) {
  const metin = await oku(join(proje.yol, isaret.dosya));
  const satirlar = metin.split('\n').filter((satir) => satir.trim());
  const secilen = isaret.tur === 'son-satir' ? satirlar.slice(-1) : satirlar.filter((satir) => satir.includes(isaret.metin));
  return secilen.join('\n').slice(0, 6000);
}

export async function projeSinyali(ayar, proje, simdi) {
  const parcalar = [];
  const commitler = (await git(proje.yol, 'log', '-20', '--since=3 days ago', '--format=%h %ad %s', '--date=short')).trim();
  if (commitler) parcalar.push(`#### Son commit'ler\n${commitler}`);
  for (const isaret of proje.isaretler ?? []) {
    const yazi = await isaretOku(proje, isaret);
    if (yazi) parcalar.push(`#### ${isaret.dosya}\n${yazi}`);
  }
  for (const not of await kasaNotlari(ayar.kasa, proje.ad, simdi - 3 * 86_400_000)) parcalar.push(`#### Açık nokta: ${not.yol}\n${not.acik}`);
  const metin = sirGizle(parcalar.join('\n\n'));
  return { ad: proje.ad, metin, ozet: ozet(metin) };
}
