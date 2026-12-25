import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { setTimeout as bekle } from 'node:timers/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const evYolu = (yol) => (yol.startsWith('~') ? join(homedir(), yol.slice(1)) : resolve(yol));

export const ozet = (metin) => createHash('sha256').update(metin).digest('hex').slice(0, 12);

export async function oku(yol, yoksa = '') {
  try {
    return await readFile(yol, 'utf8');
  } catch (hata) {
    if (hata.code === 'ENOENT') return yoksa;
    throw hata;
  }
}

export async function yaz(yol, metin) {
  await mkdir(dirname(yol), { recursive: true });
  const gecici = `${yol}.${process.pid}.tmp`;
  await writeFile(gecici, metin, { flush: true });
  // Windows'ta virüs tarayıcı ya da eşitleyici dosyayı kısa süre tutabilir.
  for (let deneme = 0; ; deneme += 1) {
    try {
      return await rename(gecici, yol);
    } catch (hata) {
      if (deneme === 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(hata.code)) {
        await rm(gecici, { force: true });
        throw hata;
      }
      await bekle(50 * 2 ** deneme);
    }
  }
}

// Yerel gün: gece 02:00'deki tur, UTC'ye göre bir önceki güne yazılmamalı.
export function gun(tarih = new Date()) {
  const iki = (sayi) => String(sayi).padStart(2, '0');
  return `${tarih.getFullYear()}-${iki(tarih.getMonth() + 1)}-${iki(tarih.getDate())}`;
}

const sirlar = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  /(?<=\bBearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
  /(?<=:\/\/)[^\s/:@]*:[^\s/@]+(?=@)/g,
  /\bTR\d{2}(?: ?\d{4}){5} ?\d{2}\b/g,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /(?<!\d)(?:\+?90[ -]?|0)\(?5\d{2}\)?[ -]?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)/g,
];

// Her 11 haneli sayı kimlik numarası değildir (ilan ve kayıt numaraları); yalnız denetim haneleri tutan gizlenir.
function kimlikNoMu(yazi) {
  const h = [...yazi].map(Number);
  const tek = h[0] + h[2] + h[4] + h[6] + h[8];
  const cift = h[1] + h[3] + h[5] + h[7];
  return (tek * 7 - cift + 100) % 10 === h[9] && (tek + cift + h[9]) % 10 === h[10];
}

export function sirGizle(metin) {
  let sonuc = metin.replace(/(?<!\d)[1-9]\d{10}(?!\d)/g, (sayi) => (kimlikNoMu(sayi) ? '[gizlendi]' : sayi));
  for (const desen of sirlar) sonuc = sonuc.replace(desen, '[gizlendi]');
  return sonuc.replace(/((?:password|passwd|parola|şifre|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, '$1[gizlendi]');
}

function kelimeler(metin) {
  return new Set(metin.toLocaleLowerCase('tr').match(/[\p{L}\p{N}]{3,}/gu) ?? []);
}

export function benzer(a, b, esik = 0.6) {
  const [x, y] = [kelimeler(a), kelimeler(b)];
  if (!x.size || !y.size) return false;
  const ortak = [...x].filter((kelime) => y.has(kelime)).length;
  return ortak / Math.min(x.size, y.size) >= esik;
}

// Windows'ta npm komutları .cmd dosyasıdır ve kabuk ister. Kabuğa yalnız yapılandırmadaki
// sabit argümanlar gider; istem ve model çıktısı her zaman stdin'den geçer.
export function calistir(komut, args, { girdi, cwd, sureMs = 600_000, kabuk = false, env } = {}) {
  return new Promise((coz, reddet) => {
    const ortam = env ? { ...process.env, ...env } : process.env;
    // kabuk: 'ham' -> komut, sahibin ayarındaki tam bir kabuk satırıdır (örneğin test komutu); olduğu gibi çalışır.
    const surec = kabuk === 'ham'
      ? spawn(komut, { cwd, shell: true, windowsHide: true, env: ortam })
      : kabuk
      ? spawn([komut, ...args].map((parca) => (/^[\w./:=\\-]+$/.test(parca) ? parca : `"${parca}"`)).join(' '), { cwd, shell: true, windowsHide: true, env: ortam })
      : spawn(komut, args, { cwd, windowsHide: true, env: ortam });
    let cikti = '';
    let hata = '';
    let sureDoldu = false;
    const zaman = setTimeout(() => {
      sureDoldu = true;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(surec.pid), '/t', '/f'], { windowsHide: true });
      else surec.kill('SIGKILL');
    }, sureMs);
    surec.stdout.setEncoding('utf8').on('data', (parca) => { cikti += parca; });
    surec.stderr.setEncoding('utf8').on('data', (parca) => { hata += parca; });
    surec.stdin.on('error', () => {});
    surec.on('error', (sorun) => { clearTimeout(zaman); reddet(sorun); });
    surec.on('close', (kod) => { clearTimeout(zaman); coz({ kod, cikti, hata, sureDoldu }); });
    surec.stdin.end(girdi ?? '');
  });
}

export async function git(cwd, ...args) {
  const sonuc = await calistir('git', ['-C', cwd, ...args], { sureMs: 120_000 });
  if (sonuc.kod !== 0) throw new Error(`git ${args[0]}: ${sonuc.hata.trim()}`);
  return sonuc.cikti;
}
