import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { evYolu, sirGizle } from './ortak.mjs';

async function yeniDosyalar(kok, sonra) {
  const bulunan = [];
  const adlar = await readdir(kok, { recursive: true }).catch((hata) => {
    if (hata.code === 'ENOENT') return [];
    throw hata;
  });
  for (const ad of adlar) {
    if (!ad.endsWith('.jsonl') || /[\\/]subagents[\\/]/.test(ad)) continue;
    const yol = join(kok, ad);
    const bilgi = await stat(yol).catch(() => null);
    if (bilgi && bilgi.mtimeMs > sonra) bulunan.push(yol);
  }
  return bulunan;
}

const KONSEY = /bağımsız konsey üyesisin|aşağıda diğer konsey üyelerinin/i;

const metni = (icerik) => (typeof icerik === 'string' ? icerik
  : (Array.isArray(icerik) ? icerik : []).filter(({ type }) => ['text', 'input_text', 'output_text'].includes(type)).map(({ text }) => text).join('\n'));

// Araç çıktıları, ortam blokları ve alt ajanlar atlanır; ders sahibin sözünden ve ajanın cevabından çıkar.
export function mesajlar(metin, sonra) {
  const liste = [];
  let cwd = '';
  let otomatik = false;
  for (const satir of metin.split('\n')) {
    let kayit;
    try { kayit = JSON.parse(satir); } catch { continue; }
    if (!kayit) continue;
    // Komutla başlatılan işçi oturumları sahibin sözü değildir; Kovan kendi istemlerinden ders çıkarmamalı.
    otomatik ||= String(kayit.entrypoint ?? '').startsWith('sdk') || kayit.payload?.originator === 'codex_exec' || kayit.payload?.source === 'exec';
    cwd ||= kayit.cwd ?? kayit.payload?.cwd ?? '';
    const mesaj = kayit.type === 'response_item' && kayit.payload?.type === 'message' ? kayit.payload
      : ['user', 'assistant'].includes(kayit.type) ? kayit.message : null;
    if (!['user', 'assistant'].includes(mesaj?.role)) continue;
    const yazi = metni(mesaj.content).trim();
    // Konsey, sahibin kendi oturumlarıyla aynı klasörde çalışır; yalnız isteminin açılışından tanınır.
    if (mesaj.role === 'user' && KONSEY.test(yazi.slice(0, 300))) otomatik = true;
    if (!(Date.parse(kayit.timestamp) > sonra) || kayit.isMeta || kayit.isSidechain) continue;
    if (!yazi || (mesaj.role === 'user' && /^(?:<|# AGENTS\.md|Caveat:)/.test(yazi))) continue;
    liste.push({ kim: mesaj.role === 'user' ? 'SAHİP' : 'AJAN', yazi });
  }
  return { cwd, liste: otomatik ? [] : liste };
}

// İşçiler masaüstü uygulamasından da açılabiliyor; o zaman kaynağı yalnız klasöründen anlaşılır.
function iscininMi(cwd, haric = []) {
  const duz = (yol) => yol.replaceAll('\\', '/').toLowerCase();
  const yol = `${duz(cwd)}/`;
  return /-worktrees\//.test(yol) || haric.some((klasor) => yol.startsWith(`${duz(klasor).replace(/\/+$/, '')}/`));
}

export async function oturumlariTopla(ayar, sonra, sinir = 60_000) {
  const oturumlar = [];
  for (const kok of Object.values(ayar.oturumlar ?? {})) {
    for (const yol of await yeniDosyalar(evYolu(kok), sonra)) {
      const { cwd, liste } = mesajlar(await readFile(yol, 'utf8'), sonra);
      if (iscininMi(cwd, ayar.oturumHaric)) continue;
      if (!liste.some(({ kim }) => kim === 'SAHİP')) continue;
      const yazi = liste.map(({ kim, yazi }) => `${kim}: ${yazi.slice(0, kim === 'SAHİP' ? 1500 : 500)}`).join('\n');
      oturumlar.push(sirGizle(`### Oturum (${cwd || 'klasör bilinmiyor'})\n${yazi}`));
    }
  }
  const pay = Math.floor(sinir / Math.max(1, oturumlar.length));
  // Düzeltmeler genelde sonda olur, bu yüzden uzun oturumun sonu tutulur.
  return oturumlar.map((yazi) => (yazi.length > pay ? `${yazi.slice(0, 200)}\n[...]\n${yazi.slice(-Math.max(0, pay - 200))}` : yazi));
}
