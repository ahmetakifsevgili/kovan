// Kovan telefon paneli. Veri her zaman textContent ile yazılır; işçi çıktısındaki hiçbir metin HTML olarak çalışmaz.
const $ = (secici) => document.querySelector(secici);
const DURUM_ADI = { bekliyor: 'sırada', calisiyor: 'çalışıyor', karar: 'kararını bekliyor', birlesti: 'birleşti', takildi: 'takıldı', reddedildi: 'reddedildi', iptal: 'bırakıldı', parcalandi: 'hikâyelere bölündü' };

const hashAnahtar = new URLSearchParams(location.hash.slice(1)).get('anahtar');
if (hashAnahtar) { localStorage.setItem('kovanAnahtar', hashAnahtar); history.replaceState(null, '', location.pathname); }
let anahtar = localStorage.getItem('kovanAnahtar');

function el(etiket, ozellik = {}, ...cocuklar) {
  const dugum = document.createElement(etiket);
  for (const [ad, deger] of Object.entries(ozellik)) {
    if (ad === 'sinif') dugum.className = deger;
    else if (ad.startsWith('on')) dugum.addEventListener(ad.slice(2), deger);
    else dugum.setAttribute(ad, deger);
  }
  for (const cocuk of cocuklar.flat()) if (cocuk !== null && cocuk !== undefined) dugum.append(cocuk instanceof Node ? cocuk : document.createTextNode(String(cocuk)));
  return dugum;
}

function hataGoster(metin) {
  const kutu = $('#hata');
  kutu.textContent = metin;
  kutu.style.display = metin ? 'block' : 'none';
}

async function api(yol, govde) {
  const cevap = await fetch(yol, {
    method: govde ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${anahtar}`, ...(govde ? { 'Content-Type': 'application/json' } : {}) },
    body: govde ? JSON.stringify(govde) : undefined,
  });
  if (cevap.status === 401) { localStorage.removeItem('kovanAnahtar'); anahtar = null; girisGoster(); throw new Error('Anahtar geçersiz.'); }
  const veri = await cevap.json();
  if (!cevap.ok) throw new Error(veri.hata ?? `Hata ${cevap.status}`);
  return veri;
}

function girisGoster() { $('#giris').hidden = false; }

function kartCiz(kart) {
  const notAlani = el('textarea', { rows: '2', placeholder: 'Not (düzeltme ya da yeniden deneme için)' });
  notAlani.hidden = !kart.secenekler.some((secenek) => secenek.not);
  const dugmeler = kart.secenekler.map((secenek, sira) => el('button', {
    sinif: sira === 0 ? 'ana' : 'ikincil',
    onclick: async (olay) => {
      olay.target.disabled = true;
      try {
        const sonuc = await api(`/api/kart/${kart.id}`, { cevap: secenek.id, not: notAlani.value });
        hataGoster('');
        if (sonuc.cevap?.sonuc) olay.target.textContent = sonuc.cevap.sonuc;
        await yenile();
      } catch (hata) { hataGoster(hata.message); olay.target.disabled = false; }
    },
  }, secenek.ad));
  return el('article', { sinif: 'kart' }, el('h2', {}, kart.baslik), el('pre', {}, kart.metin), notAlani, el('div', { sinif: 'dugmeler' }, dugmeler));
}

function ciz(veri) {
  const acik = veri.kartlar;
  $('#kararSayi').textContent = acik.length ? `(${acik.length})` : '';
  const kararlar = $('#kararlar');
  kararlar.replaceChildren(...(acik.length ? acik.map(kartCiz) : [el('p', { sinif: 'bos' }, 'Senden bekleyen karar yok. Kovan çalışıyor.')]));
  if (veri.kapanan.length) {
    kararlar.append(el('h3', { sinif: 'soluk' }, 'Son kararların'), el('div', { sinif: 'kart' }, veri.kapanan.map((kart) => el('div', { sinif: 'satir' }, kart.baslik, el('div', { sinif: 'soluk' }, kart.cevap?.sonuc ?? '')))));
  }
  const isler = $('#isler');
  isler.replaceChildren(...(veri.isler.length ? [el('div', { sinif: 'kart' }, veri.isler.map((is) => el('div', { sinif: 'satir' },
    el('span', { sinif: `etiket ${is.durum}` }, DURUM_ADI[is.durum] ?? is.durum), el('strong', {}, `${is.proje}: `), is.baslik,
    el('div', { sinif: 'soluk' }, [is.bekle && is.durum === 'bekliyor' ? 'önceki hikâyeyi bekliyor' : '', is.deneme ? `${is.deneme}. deneme` : '', is.erteleme || is.sonNeden].filter(Boolean).join(' · ')))))]
    : [el('p', { sinif: 'bos' }, 'Henüz iş yok.')]));
  const proje = $('#proje');
  if (!proje.options.length) proje.replaceChildren(...veri.projeler.map((ad) => el('option', { value: ad }, ad)));
  $('#zaman').textContent = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

async function yenile() {
  if (!anahtar) return girisGoster();
  try { ciz(await api('/api/durum')); hataGoster(''); } catch (hata) { hataGoster(`Kovan'a ulaşılamadı: ${hata.message}`); }
}

for (const dugme of document.querySelectorAll('nav button')) {
  dugme.addEventListener('click', () => {
    for (const diger of document.querySelectorAll('nav button')) diger.setAttribute('aria-selected', String(diger === dugme));
    for (const ad of ['kararlar', 'isler', 'yeni']) $(`#${ad}`).hidden = ad !== dugme.dataset.sekme;
  });
}
$('#anahtarKaydet').addEventListener('click', () => {
  anahtar = $('#anahtarAlani').value.trim();
  localStorage.setItem('kovanAnahtar', anahtar);
  $('#giris').hidden = true;
  yenile();
});
$('#isFormu').addEventListener('submit', async (olay) => {
  olay.preventDefault();
  try {
    await api('/api/is', { proje: $('#proje').value, tarif: $('#tarif').value, kabul: $('#kabul').value, risk: $('#risk').value, parcala: $('#parcala').checked });
    $('#tarif').value = ''; $('#kabul').value = '';
    document.querySelector('[data-sekme="isler"]').click();
    await yenile();
  } catch (hata) { hataGoster(hata.message); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
yenile();
setInterval(yenile, 15_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) yenile(); });
