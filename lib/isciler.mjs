import { calistir } from './ortak.mjs';
import { jsonAyikla } from './model.mjs';

// İşçi ajanlar: Claude Code, Codex, agy ya da başka bir komut satırı ajanı. Hepsi aynı şekilde çağrılır:
// istem stdin'den gider, ajan çalışma kopyasının içinde çalışır. Hangi komut ve bayrakların kullanılacağı
// ayardadır; Kovan hiçbir girişe, anahtara ya da aboneliğe dokunmaz, ajan kendi girişini kullanır.

const windows = process.platform === 'win32';

export function isciSec(ayar, { rol, haric = [], aileHaric = null, tercih = null }) {
  const adaylar = (ayar.isciler ?? []).filter((isci) => isci.roller?.includes(rol) && isci.etkin !== false
    && !haric.includes(isci.ad) && (!aileHaric || isci.aile !== aileHaric));
  if (tercih) {
    const tercihli = adaylar.find(({ ad }) => ad === tercih);
    if (tercihli) return tercihli;
  }
  return adaylar[0] ?? null;
}

export async function isciCalistir(isci, istem, { cwd, sureMs, kos = calistir, rol = 'yazar' }) {
  const args = rol === 'inceleyen' && isci.inceleArgs ? isci.inceleArgs : isci.args;
  const sonuc = await kos(isci.komut, args, { girdi: istem, cwd, sureMs, kabuk: windows });
  return { ...sonuc, isci: isci.ad };
}

// Test kapısı: modelden bağımsız. Ajan "bitti" dese de test geçmezse iş bitmiş sayılmaz.
export async function testKapisi(komut, { cwd, sureMs = 900_000, kos = calistir }) {
  if (!komut) return { gecti: true, atlandi: true, cikti: '' };
  const sonuc = await kos(komut, [], { cwd, sureMs, kabuk: 'ham' });
  const cikti = `${sonuc.cikti}\n${sonuc.hata}`.trim();
  return { gecti: sonuc.kod === 0 && !sonuc.sureDoldu, cikti: cikti.length > 3000 ? `…${cikti.slice(-3000)}` : cikti, sureDoldu: sonuc.sureDoldu };
}

export function incelemeDogrula(veri) {
  const karar = veri?.karar;
  if (!['onay', 'ret'].includes(karar)) throw new Error('İnceleme kararı onay ya da ret olmalı');
  const notlar = (Array.isArray(veri.notlar) ? veri.notlar : []).filter((not) => typeof not === 'string' && not.trim()).slice(0, 8).map((not) => not.slice(0, 400));
  return { karar, notlar };
}

export async function incelet(isci, istem, secenek) {
  const sonuc = await isciCalistir(isci, istem, { ...secenek, rol: 'inceleyen' });
  if (sonuc.kod !== 0) throw new Error(`${isci.ad} inceleyemedi: ${sonuc.sureDoldu ? 'süre doldu' : sonuc.hata.trim().slice(-300) || `çıkış kodu ${sonuc.kod}`}`);
  return { ...incelemeDogrula(jsonAyikla(sonuc.cikti)), isci: isci.ad };
}
