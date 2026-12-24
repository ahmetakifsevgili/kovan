import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { benzer, git, gun, oku, ozet, yaz } from './ortak.mjs';
import { blokYaz, dersleriGuncelle, dersOku, istekKapat, istekleriOku, yollar } from './kasa.mjs';
import { dersIstemi, planIstemi } from './istem.mjs';
import { isYap } from './is.mjs';
import { yerVarMi } from './kaynak.mjs';
import { modelKur } from './model.mjs';
import { oturumlariTopla } from './oturum.mjs';
import { projeSinyali } from './sinyal.mjs';

// Bakılmamış bu kadar dal birikince, sahibin isteği yoksa yeni iş üretilmez.
const DAL_SINIRI = 3;

const yazi = (deger) => typeof deger === 'string' && deger.trim() !== '';

export function dersDogrula(veri) {
  if (!Array.isArray(veri.dersler)) throw new Error('dersler listesi yok');
  return veri.dersler.filter(({ ders }) => yazi(ders)).slice(0, 5).map(({ ders, proje }) => ({ ders: ders.slice(0, 300), proje: yazi(proje) ? proje : 'genel' }));
}

export function planDogrula(veri, projeler) {
  const adlar = projeler.map(({ ad }) => ad);
  if (!Array.isArray(veri.harita)) throw new Error('harita listesi yok');
  const harita = veri.harita.filter(({ proje, durum }) => adlar.includes(proje) && yazi(durum));
  const sorular = (Array.isArray(veri.sorular) ? veri.sorular : []).filter(yazi).slice(0, 3);
  const is = veri.is ?? null;
  if (is) {
    if (!adlar.includes(is.proje)) throw new Error('iş bilinmeyen bir projeye ait');
    if (![is.baslik, is.neden, is.tarif, is.kabul].every(yazi)) throw new Error('iş tarifi eksik');
    is.baslik = is.baslik.replace(/[^\p{L}\p{N} .,/()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!is.baslik) throw new Error('iş başlığı boş');
    if (!['small', 'normal', 'critical'].includes(is.risk)) is.risk = 'normal';
    is.dersler = Array.isArray(is.dersler) ? is.dersler : [];
  }
  const cevaplar = (Array.isArray(veri.cevaplar) ? veri.cevaplar : []).filter(yazi);
  return { harita, sorular, cevaplar, is };
}

export function mesajYaz({ tarih, is, sonuc, sorular, dersler, hatalar, bekleyen = [] }) {
  const satirlar = [`# Kovan, ${tarih}`, ''];
  if (sonuc?.sonuc === 'hazir') {
    satirlar.push(`**${is.proje}: ${is.baslik}.** ${is.neden}`, '',
      `Testler ve başka bir modelin incelemesi geçti. ${sonuc.dosyalar.length} dosya değişti, ana dala dokunulmadı.`, `Dal: \`${sonuc.dal}\``);
  } else if (sonuc?.sonuc === 'yarim') {
    satirlar.push(`**${is.proje}: ${is.baslik}** yarım kaldı. ${sonuc.neden}`, '',
      `Yazılan kod saklandı ama onaylanmadı, bu haliyle birleştirme. ${sonuc.dosyalar.length} dosya değişti.`, `Dal: \`${sonuc.dal}\``);
  } else if (sonuc) satirlar.push(`**${is.proje}: ${is.baslik}** ${sonuc.sonuc === 'ertelendi' ? 'ertelendi' : 'olmadı'}. ${sonuc.neden}`);
  else if (is) satirlar.push(`**Sıradaki iş, ${is.proje}: ${is.baslik}.** ${is.neden}`);
  else satirlar.push('Yapmaya değer yeni bir iş çıkmadı.');
  if (bekleyen.length) satirlar.push('', '**Bakmanı bekleyen dallar**', ...bekleyen.map(({ baslik, dal }) => `- ${baslik}: \`${dal}\``));
  if (sorular.length) satirlar.push('', '**Senden cevap bekleyenler**', ...sorular.map((soru, sira) => `${sira + 1}. ${soru}`));
  if (dersler.length) satirlar.push('', '**Son oturumlardan öğrendiklerim**', ...dersler.map(({ yazi: ders }) => `- ${ders}`));
  if (hatalar.length) satirlar.push('', '**Çalışmayanlar**', ...hatalar.map((hata) => `- ${hata}`));
  return `${satirlar.join('\n')}\n`;
}

async function durumOku(yol) {
  const metin = await oku(yol, '{"gecmis":[]}');
  try {
    return { durum: JSON.parse(metin), yedekten: false };
  } catch (hata) {
    const yedek = await oku(`${yol}.yedek`);
    if (!yedek) throw new Error(`Durum dosyası bozuk ve yedeği yok: ${yol}`, { cause: hata });
    return { durum: JSON.parse(yedek), yedekten: true };
  }
}

function yasiyor(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (hata) {
    return hata.code === 'EPERM';
  }
}

// Bilgisayar tur sırasında kapanırsa kilit geride kalır. Sahibi yaşamayan ya da bir günü geçen kilit devralınır.
async function kilitle(yol) {
  const eski = await stat(yol).catch(() => null);
  if (eski) {
    const pid = Number(await oku(yol));
    if ((pid > 0 && !yasiyor(pid)) || Date.now() - eski.mtimeMs > 24 * 3_600_000) await rm(yol, { force: true });
  }
  try {
    await writeFile(yol, String(process.pid), { flag: 'wx' });
  } catch (hata) {
    if (hata.code === 'EEXIST') throw new Error(`Başka bir tur çalışıyor. Çalışmadığından eminsen şu dosyayı sil: ${yol}`);
    throw hata;
  }
}

async function birlesenleriIsaretle(ayar, gecmis) {
  for (const kayit of gecmis.filter(({ sonuc }) => sonuc === 'hazir')) {
    const proje = ayar.projeler.find(({ ad }) => ad === kayit.proje);
    if (proje && await git(proje.yol, 'merge-base', '--is-ancestor', kayit.uc, 'HEAD').then(() => true, () => false)) kayit.sonuc = 'birlesti';
  }
}

export async function tur(ayar, { isVar = true, simdi = new Date(), sor = modelKur(ayar), kos, yer = yerVarMi } = {}) {
  await mkdir(ayar.durum, { recursive: true });
  const kilit = join(ayar.durum, 'kilit');
  await kilitle(kilit);
  try {
    const tarih = gun(simdi);
    const durumYolu = join(ayar.durum, 'durum.json');
    const { durum, yedekten } = await durumOku(durumYolu);
    const yol = yollar(ayar);
    durum.sorulanlar ??= [];
    durum.kararlar ??= [];
    const kaydet = async () => {
      const metin = JSON.stringify(durum, null, 2);
      await yaz(durumYolu, metin);
      await yaz(`${durumYolu}.yedek`, metin);
    };
    const hatalar = yedekten ? ['Durum dosyası bozuktu, yedeğinden devam ettim.'] : [];
    for (const kayit of durum.gecmis.filter(({ sonuc }) => sonuc === 'suruyor')) {
      kayit.sonuc = 'kesildi';
      hatalar.push(`Önceki tur "${kayit.baslik}" işi sürerken kesilmiş, iş yeniden seçilebilir.`);
    }
    const modeller = [];
    const danis = async (konu, istem, dogrula) => {
      const { veri, model, atlanan = [] } = await sor(istem, dogrula);
      modeller.push(`${konu}: ${model}${atlanan.length ? ` (atlanan: ${atlanan.join(' · ')})` : ''}`);
      return veri;
    };
    let mevcut = dersOku(await oku(yol.dersler));
    let eklenen = [];

    // 1. Önce günden öğren.
    const oturumlar = await oturumlariTopla(ayar, durum.oturumZamani ?? +simdi - 86_400_000);
    if (oturumlar.length) {
      try {
        const veri = await danis('dersler', dersIstemi(oturumlar, mevcut), dersDogrula);
        ({ dersler: mevcut, eklenen } = await dersleriGuncelle(ayar, veri, [], simdi));
        durum.oturumZamani = +simdi;
        await kaydet();
      } catch (hata) { hatalar.push(`Günün dersleri çıkarılamadı: ${hata.message}`); }
    }

    // 2. Projelere bak. Hiçbir şey değişmediyse planlayan model uyandırılmaz.
    await birlesenleriIsaretle(ayar, durum.gecmis);
    const sinyaller = [];
    for (const proje of ayar.projeler) {
      try { sinyaller.push(await projeSinyali(ayar, proje, +simdi)); } catch (hata) { hatalar.push(`${proje.ad} okunamadı: ${hata.message}`); }
    }
    const istekler = await istekleriOku(ayar);
    const iz = ozet(JSON.stringify([sinyaller.map(({ ad, ozet: deger }) => [ad, deger]), istekler, durum.gecmis.length]));
    if (iz === durum.iz && !eklenen.length && !hatalar.length) {
      await kaydet();
      return { sessiz: true };
    }

    // 3. Haritayı yenile, tek iş seç.
    let yeniIz = durum.iz;
    let plan = { harita: [], sorular: [], cevaplar: [], is: null };
    if (sinyaller.length) {
      try {
        const istem = planIstemi({ sinyaller, istekler, dersler: mevcut, gecmis: durum.gecmis.slice(-30), harita: await oku(yol.harita), sorulanlar: durum.sorulanlar.slice(-20), kararlar: durum.kararlar.slice(-30) });
        plan = await danis('plan', istem, (veri) => planDogrula(veri, ayar.projeler));
        // İz yalnız tur bitince yazılır (aşağıda); yarıda kesilen tur yeniden planlanmalı. 'bak' iş yaptırmaz; aynı işi ardından gelen gece turu görebilmeli.
        if (isVar) yeniIz = iz;
      } catch (hata) { hatalar.push(`Plan çıkarılamadı: ${hata.message}`); }
    }
    if (plan.harita.length) {
      const icerik = [`Son bakış: ${tarih}`, ...plan.harita.map(({ proje, durum: hal, siradaki }) => `## ${proje}\n${hal}${yazi(siradaki) ? `\n\nSıradaki: ${siradaki}` : ''}`)].join('\n\n');
      await yaz(yol.harita, blokYaz(await oku(yol.harita), icerik, 'Şu an'));
    }
    const istendi = plan.is?.istek && istekler.includes(plan.is.istek);
    if (plan.is && !istendi && durum.gecmis.some(({ proje, baslik, sonuc }) => !['ertelendi', 'kesildi'].includes(sonuc) && proje === plan.is.proje && benzer(baslik, plan.is.baslik))) plan.is = null;

    plan.sorular = plan.sorular.filter((soru) => !durum.sorulanlar.some((eski) => benzer(eski.soru, soru, 0.8)));
    if (isVar) durum.sorulanlar.push(...plan.sorular.map((soru, sira) => ({ tarih, no: sira + 1, soru })));
    for (const karar of plan.cevaplar.filter((cevap) => isVar && istekler.includes(cevap) && cevap !== plan.is?.istek)) {
      durum.kararlar.push({ tarih, karar });
      // Önce karar kaydedilir, sonra istek kapanır: arada kesilirse cevap kaybolmaz.
      await kaydet();
      await istekKapat(ayar, karar);
    }
    const bekleyen = durum.gecmis.filter(({ sonuc: hal }) => hal === 'hazir');
    if (plan.is && isVar && !istendi && bekleyen.length >= DAL_SINIRI) plan.is = null;

    // 4. İşi yaptır, 5. sonucu yaz.
    let sonuc = null;
    if (plan.is && isVar) {
      const proje = ayar.projeler.find(({ ad }) => ad === plan.is.proje);
      const kayit = { tarih, proje: proje.ad, baslik: plan.is.baslik, sonuc: 'suruyor' };
      durum.gecmis.push(kayit);
      await kaydet();
      try {
        const engel = await yer(ayar, proje);
        sonuc = engel ? { sonuc: 'ertelendi', neden: engel }
          : await isYap(ayar, proje, plan.is, mevcut, { tarih, ...(kos ? { kos } : {}) });
      } catch (hata) { sonuc = { sonuc: 'olmadi', neden: hata.message }; }
      const kullanilan = plan.is.dersler;
      if (kullanilan.length) await dersleriGuncelle(ayar, [], kullanilan, simdi);
      Object.assign(kayit, { sonuc: sonuc.sonuc, ...(sonuc.dal ? { dal: sonuc.dal, uc: sonuc.uc } : {}) });
      await kaydet();
      if (sonuc.sonuc === 'ertelendi') yeniIz = undefined;
      if (istendi && sonuc.sonuc === 'hazir') await istekKapat(ayar, plan.is.istek);
    }
    durum.iz = yeniIz;
    const mesaj = mesajYaz({ tarih, is: plan.is, sonuc, sorular: plan.sorular, dersler: eklenen, hatalar, bekleyen });
    if (isVar) {
      const onceki = await oku(yol.sabah(tarih));
      await yaz(yol.sabah(tarih), onceki ? `${mesaj}\n---\n\n${onceki}` : mesaj);
    }
    await kaydet();
    return { sessiz: false, mesaj, modeller };
  } finally {
    await rm(kilit, { force: true });
  }
}
