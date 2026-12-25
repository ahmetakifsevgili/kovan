import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gun, oku, yaz } from './ortak.mjs';
import { yoneticiKur } from './yonetici.mjs';
import { modelKur } from './model.mjs';
import { tur } from './tur.mjs';

// Telefon paneli (PWA) ve sürekli çalışan Kovan servisi. Panel bilgisayardan sunulur, telefondan
// Tailscale ile açılır. Her API çağrısı ilk açılışta verilen anahtarı ister; anahtar çerez değil başlık
// olarak gittiği için başka bir site panel adına istek atamaz.

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const DOSYALAR = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/ikon.svg': ['ikon.svg', 'image/svg+xml'],
};
const GUVENLIK = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};

export async function anahtarAl(durum) {
  const yol = join(durum, 'sunucu.json');
  const metin = await oku(yol);
  if (metin) return JSON.parse(metin).anahtar;
  const anahtar = randomBytes(24).toString('base64url');
  await yaz(yol, JSON.stringify({ anahtar }, null, 2));
  return anahtar;
}

const esit = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
};

async function govdeOku(istek, sinir = 16_384) {
  let boyut = 0;
  const parcalar = [];
  for await (const parca of istek) {
    boyut += parca.length;
    if (boyut > sinir) throw Object.assign(new Error('İstek çok büyük'), { kod: 413 });
    parcalar.push(parca);
  }
  const metin = Buffer.concat(parcalar).toString('utf8');
  try { return metin ? JSON.parse(metin) : {}; } catch { throw Object.assign(new Error('Geçersiz JSON'), { kod: 400 }); }
}

const isOzeti = (is) => ({
  id: is.id, proje: is.proje, baslik: is.baslik, durum: is.durum, bekle: Boolean(is.bekle), deneme: is.denemeler.length, kaynak: is.kaynak,
  sonNeden: is.denemeler.at(-1)?.neden ?? '', erteleme: is.erteleme ?? '', olusturma: is.olusturma, guncelleme: is.guncelleme ?? is.olusturma,
});

// Gözlem: Zoe'nin gözlem panosu gibi, ama modelden bağımsız. Kovan token sayamaz (işçiler kendi
// aboneliğiyle çalışır), bu yüzden ölçü deneme, sonuç, süre ve neden üzerinden tutulur.
export function gozlemOzeti(isler, { simdi = new Date(), sinir = null } = {}) {
  const gunOnce = +simdi - 86_400_000;
  const denemeler = isler.flatMap((is) => is.denemeler.map((deneme) => ({ ...deneme, proje: is.proje })));
  const sonGun = denemeler.filter((deneme) => Date.parse(deneme.baslangic ?? deneme.bitis ?? 0) >= gunOnce);
  const isciler = {};
  for (const deneme of denemeler.filter((d) => d.isci && d.isci !== '-')) {
    const kayit = (isciler[deneme.isci] ??= { deneme: 0, gecti: 0, sureMs: 0, sureSay: 0 });
    kayit.deneme += 1;
    if (deneme.sonuc === 'gecti') kayit.gecti += 1;
    const sure = Date.parse(deneme.bitis) - Date.parse(deneme.baslangic);
    if (Number.isFinite(sure) && sure >= 0) { kayit.sureMs += sure; kayit.sureSay += 1; }
  }
  const nedenler = {};
  for (const deneme of sonGun.filter((d) => d.sonuc !== 'gecti' && d.neden)) {
    const tur = deneme.neden.split(':')[0].slice(0, 60);
    nedenler[tur] = (nedenler[tur] ?? 0) + 1;
  }
  const durumlar = {};
  for (const is of isler) durumlar[is.durum] = (durumlar[is.durum] ?? 0) + 1;
  return {
    durumlar,
    son24: { deneme: sonGun.length, gecti: sonGun.filter((d) => d.sonuc === 'gecti').length, sinir },
    isciler: Object.entries(isciler).map(([ad, k]) => ({ ad, deneme: k.deneme, gecti: k.gecti, oran: k.deneme ? Math.round((100 * k.gecti) / k.deneme) : 0, ortSureDk: k.sureSay ? Math.round(k.sureMs / k.sureSay / 6000) / 10 : null }))
      .sort((a, b) => b.deneme - a.deneme),
    nedenler: Object.entries(nedenler).map(([neden, sayi]) => ({ neden, sayi })).sort((a, b) => b.sayi - a.sayi).slice(0, 5),
    projeler: [...new Set(isler.map((is) => is.proje))].map((proje) => ({ proje, birlesti: isler.filter((is) => is.proje === proje && is.durum === 'birlesti').length, acik: isler.filter((is) => is.proje === proje && ['bekliyor', 'calisiyor', 'karar', 'takildi'].includes(is.durum)).length })),
  };
}

const KANIT_TURLERI = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  webm: 'video/webm', mp4: 'video/mp4', txt: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
  html: 'text/plain; charset=utf-8', htm: 'text/plain; charset=utf-8',
};

export function panelKur(ayar, yonetici, anahtar) {
  return createServer(async (istek, cevap) => {
    const gonder = (kod, veri, tur = 'application/json; charset=utf-8') => {
      cevap.writeHead(kod, { 'Content-Type': tur, ...GUVENLIK });
      cevap.end(typeof veri === 'string' || Buffer.isBuffer(veri) ? veri : JSON.stringify(veri));
    };
    try {
      const url = new URL(istek.url, 'http://kovan');
      const dosya = DOSYALAR[url.pathname];
      if (istek.method === 'GET' && dosya) return gonder(200, await readFile(join(WEB, dosya[0])), dosya[1]);
      if (!url.pathname.startsWith('/api/')) return gonder(404, { hata: 'Yok' });
      const verilen = /^Bearer (.+)$/.exec(istek.headers.authorization ?? '')?.[1];
      if (!verilen || !esit(verilen, anahtar)) return gonder(401, { hata: 'Anahtar gerekli' });

      if (istek.method === 'GET' && url.pathname === '/api/durum') {
        const [isler, kartlar] = [await yonetici.kuyruk.isler(), await yonetici.kuyruk.kartlar()];
        return gonder(200, {
          projeler: ayar.projeler.map(({ ad }) => ad),
          isler: isler.slice(-60).reverse().map(isOzeti),
          kartlar: kartlar.filter(({ durum }) => durum === 'acik').reverse(),
          kapanan: kartlar.filter(({ durum }) => durum !== 'acik').slice(-10).reverse(),
        });
      }
      if (istek.method === 'GET' && url.pathname === '/api/gozlem') {
        return gonder(200, gozlemOzeti(await yonetici.kuyruk.isler(), { sinir: yonetici.secenek.gunlukDenemeSiniri }));
      }
      if (istek.method === 'POST' && url.pathname === '/api/is') {
        const { proje, tarif, kabul, risk, parcala } = await govdeOku(istek);
        if (!ayar.projeler.some(({ ad }) => ad === proje)) return gonder(400, { hata: 'Böyle bir proje yok' });
        const is = await yonetici.isEkle({ proje, tarif: String(tarif ?? ''), kabul: String(kabul ?? ''), risk, kaynak: 'telefon', parcala: parcala === true });
        yonetici.tik().catch(() => {});
        return gonder(201, isOzeti(is));
      }
      // Kanıt dosyaları: yalnız kuyruktaki bir işin kendi kanıt klasöründen, yalnız bilinen türler.
      const kanitYolu = /^\/api\/kanit\/(is-[\w-]+)\/(\d{1,3})\/([\w.-]{1,120})$/.exec(url.pathname);
      if (istek.method === 'GET' && kanitYolu) {
        const [, isId, sira, ad] = kanitYolu;
        const tur = KANIT_TURLERI[ad.split('.').at(-1).toLowerCase()];
        if (!tur || ad.startsWith('.') || !(await yonetici.kuyruk.is(isId))) return gonder(404, { hata: 'Yok' });
        const icerik = await readFile(join(ayar.durum, 'kanit', isId, sira, ad)).catch(() => null);
        return icerik ? gonder(200, icerik, tur) : gonder(404, { hata: 'Yok' });
      }
      const kartYolu = /^\/api\/kart\/([\w-]+)$/.exec(url.pathname);
      if (istek.method === 'POST' && kartYolu) {
        const { cevap: secim, not } = await govdeOku(istek);
        try {
          const kart = await yonetici.kartCevapla(kartYolu[1], String(secim ?? ''), not);
          yonetici.tik().catch(() => {});
          return gonder(200, kart);
        } catch (hata) { return gonder(409, { hata: hata.message }); }
      }
      return gonder(404, { hata: 'Yok' });
    } catch (hata) {
      return gonder(hata.kod ?? 500, { hata: hata.kod ? hata.message : 'Sunucu hatası' });
    }
  });
}

async function servisKilidi(durum) {
  await mkdir(durum, { recursive: true });
  const yol = join(durum, 'servis.kilit');
  const eski = await stat(yol).catch(() => null);
  if (eski) {
    const pid = Number(await oku(yol));
    let yasiyor = false;
    try { process.kill(pid, 0); yasiyor = true; } catch (hata) { yasiyor = hata.code === 'EPERM'; }
    if (pid > 0 && yasiyor) throw new Error(`Kovan zaten çalışıyor (süreç ${pid}). Durdurmak için o pencereyi kapat.`);
    await rm(yol, { force: true });
  }
  await writeFile(yol, String(process.pid), { flag: 'wx' });
  return yol;
}

export async function servisCalisiyorMu(durum) {
  const pid = Number(await oku(join(durum, 'servis.kilit')));
  if (!(pid > 0) || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (hata) { return hata.code === 'EPERM'; }
}

// `kovan basla`: panel + sürekli yönetici + gece turu. Pencere açık kaldıkça çalışır.
export async function servisBaslat(ayar, { log = console.log, aralikMs, yonetici = yoneticiKur(ayar, { sor: ayar.dusunen?.length ? modelKur(ayar) : null }) } = {}) {
  const kilit = await servisKilidi(ayar.durum);
  const anahtar = await anahtarAl(ayar.durum);
  // Varsayılan yalnız bu bilgisayar. Telefon için ayara Tailscale adresi (100.x.y.z) eklenir; 0.0.0.0 önerilmez.
  const dinle = ayar.yonetici?.dinle ?? [{ host: '127.0.0.1', port: 7420 }];
  const sunucular = [];
  try {
    for (const { host, port } of dinle) {
      const sunucu = panelKur(ayar, yonetici, anahtar);
      await new Promise((coz, reddet) => { sunucu.once('error', reddet); sunucu.listen(port, host, () => { sunucu.off('error', reddet); coz(); }); });
      sunucular.push(sunucu);
      log(`Panel: http://${host}:${sunucu.address().port}/#anahtar=${anahtar}`);
    }
  } catch (hata) {
    await Promise.all(sunucular.map((sunucu) => new Promise((coz) => sunucu.close(coz))));
    await rm(kilit, { force: true });
    throw new Error(`Panel açılamadı: ${hata.message}`);
  }
  const [panel] = sunucular;
  const bekleme = aralikMs ?? (ayar.yonetici?.aralikSn ?? 60) * 1000;
  let duruyor = false;
  let geceGunu = null;
  let zamanlayici;
  const turAt = async () => {
    try {
      const { baslatilan } = await yonetici.tik();
      if (baslatilan) log(`${new Date().toLocaleTimeString('tr-TR')} ${baslatilan} iş başladı.`);
      const saat = ayar.yonetici?.geceSaati;
      const simdi = new Date();
      if (saat && geceGunu !== gun(simdi) && simdi.toTimeString().slice(0, 5) >= saat && ayar.isci?.zsRun) {
        geceGunu = gun(simdi);
        const sonuc = await tur(ayar, { isVar: true });
        if (!sonuc.sessiz) await yonetici.kuyruk.kartEkle({ tur: 'bilgi', baslik: `Gece turu, ${geceGunu}`, metin: sonuc.mesaj, secenekler: [{ id: 'okudum', ad: 'Okudum' }] });
      }
    } catch (hata) { log(`Tur hatası: ${hata.message}`); }
    if (!duruyor) zamanlayici = setTimeout(turAt, bekleme);
  };
  zamanlayici = setTimeout(turAt, 0);
  let durus;
  const dur = () => (durus ??= (async () => {
    duruyor = true;
    clearTimeout(zamanlayici);
    await Promise.all(sunucular.map((sunucu) => new Promise((coz) => { sunucu.close(coz); sunucu.closeAllConnections(); })));
    await yonetici.tik().catch(() => {});
    await Promise.allSettled([...yonetici.calisan.values()]);
    await rm(kilit, { force: true });
  })());
  return { dur, anahtar, panel, yonetici };
}
