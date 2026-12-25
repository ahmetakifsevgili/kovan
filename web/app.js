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
  return el('article', { sinif: 'kart' }, el('h2', {}, kart.baslik), el('pre', {}, kart.metin), kanitCiz(kart), notAlani, el('div', { sinif: 'dugmeler' }, dugmeler));
}

// Kanıt: işçinin bıraktığı ekran görüntüsü, video ya da rapor. Anahtar başlıkla istenir, sayfaya blob olarak konur.
function kanitCiz(kart) {
  const kanit = kart.veri?.kanit;
  if (!kanit?.dosyalar?.length || !kart.isId) return null;
  const alan = el('div', { sinif: 'kanit' });
  for (const ad of kanit.dosyalar) {
    const kutu = el('figure', {}, el('figcaption', { sinif: 'soluk' }, ad));
    alan.append(kutu);
    fetch(`/api/kanit/${encodeURIComponent(kart.isId)}/${kanit.sira}/${encodeURIComponent(ad)}`, { headers: { Authorization: `Bearer ${anahtar}` } })
      .then((cevap) => (cevap.ok ? cevap.blob() : Promise.reject(new Error(String(cevap.status)))))
      .then(async (blob) => {
        if (blob.type.startsWith('image/')) kutu.prepend(el('img', { src: URL.createObjectURL(blob), alt: ad }));
        else if (blob.type.startsWith('video/')) kutu.prepend(el('video', { src: URL.createObjectURL(blob), controls: '', playsinline: '' }));
        else kutu.prepend(el('pre', {}, (await blob.text()).slice(0, 4000)));
      })
      .catch(() => kutu.append(el('span', { sinif: 'soluk' }, ' (açılamadı)')));
  }
  return alan;
}

function ciz(veri) {
  const acik = veri.kartlar;
  $('#kararSayi').textContent = acik.length ? `(${acik.length})` : '';
  const kararlar = $('#kararlar');
  kararlar.replaceChildren(...(acik.length ? acik.map(kartCiz) : [el('p', { sinif: 'bos' }, 'Senden bekleyen karar yok. Kovan çalışıyor.')]));
  if (veri.kapanan.length) {
    kararlar.append(el('h3', { sinif: 'soluk' }, 'Son kararların'), el('div', { sinif: 'kart' }, veri.kapanan.map((kart) => el('div', { sinif: 'satir' }, kart.baslik, el('div', { sinif: 'soluk' }, kart.cevap?.sonuc ?? '')))));
  }
  // Antfarm panosu gibi: her durum bir sütun, telefonda yana kaydırılır.
  const SUTUNLAR = [['Sırada', ['bekliyor']], ['Çalışıyor', ['calisiyor']], ['Kararında', ['karar', 'takildi']], ['Bitti', ['birlesti', 'reddedildi', 'iptal', 'parcalandi']]];
  const isSatiri = (is) => el('div', { sinif: 'satir' },
    el('span', { sinif: `etiket ${is.durum}` }, DURUM_ADI[is.durum] ?? is.durum), el('strong', {}, `${is.proje}: `), is.baslik,
    el('div', { sinif: 'soluk' }, [is.bekle && is.durum === 'bekliyor' ? 'önceki hikâyeyi bekliyor' : '', is.deneme ? `${is.deneme}. deneme` : '', is.erteleme || is.sonNeden].filter(Boolean).join(' · ')));
  $('#isler').replaceChildren(...(veri.isler.length ? [el('div', { sinif: 'pano' }, SUTUNLAR.map(([ad, durumlar]) => {
    const ait = veri.isler.filter((is) => durumlar.includes(is.durum));
    return el('div', { sinif: 'sutun' }, el('h3', {}, `${ad} (${ait.length})`), el('div', { sinif: 'kart' }, ait.length ? ait.map(isSatiri) : el('p', { sinif: 'soluk' }, 'Boş')));
  }))] : [el('p', { sinif: 'bos' }, 'Henüz iş yok.')]));
  const proje = $('#proje');
  if (!proje.options.length) proje.replaceChildren(...veri.projeler.map((ad) => el('option', { value: ad }, ad)));
  $('#zaman').textContent = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function gozlemCiz(g) {
  const rakam = (ad, deger) => el('div', { sinif: 'rakam' }, el('b', {}, deger), el('span', { sinif: 'soluk' }, ad));
  const oran = g.son24.deneme ? Math.round((100 * g.son24.gecti) / g.son24.deneme) : 0;
  $('#gozlem').replaceChildren(
    el('div', { sinif: 'rakamlar' }, rakam('Son 24 saat deneme', `${g.son24.deneme}${g.son24.sinir ? `/${g.son24.sinir}` : ''}`), rakam('Geçen', g.son24.gecti), rakam('Başarı', `%${oran}`)),
    el('h3', { sinif: 'soluk' }, 'İşçiler'),
    el('div', { sinif: 'kart' }, g.isciler.length ? g.isciler.map((i) => el('div', { sinif: 'satir' }, el('strong', {}, i.ad),
      ` · ${i.deneme} deneme · %${i.oran} geçti${i.ortSureDk !== null ? ` · ortalama ${i.ortSureDk} dk` : ''}`,
      el('div', { sinif: 'cubuk', style: `width:${Math.max(4, i.oran)}%` }))) : el('p', { sinif: 'soluk' }, 'Henüz deneme yok.')),
    el('h3', { sinif: 'soluk' }, 'Son 24 saatte en sık olmama nedenleri'),
    el('div', { sinif: 'kart' }, g.nedenler.length ? g.nedenler.map((n) => el('div', { sinif: 'satir' }, `${n.sayi} × ${n.neden}`)) : el('p', { sinif: 'soluk' }, 'Yok.')),
    el('h3', { sinif: 'soluk' }, 'Projeler'),
    el('div', { sinif: 'kart' }, g.projeler.map((p) => el('div', { sinif: 'satir' }, el('strong', {}, p.proje), ` · ${p.acik} açık · ${p.birlesti} birleşti`))),
  );
}

async function yenile() {
  if (!anahtar) return girisGoster();
  try {
    ciz(await api('/api/durum'));
    if (!$('#gozlem').hidden) gozlemCiz(await api('/api/gozlem'));
    hataGoster('');
  } catch (hata) { hataGoster(`Kovan'a ulaşılamadı: ${hata.message}`); }
}

// Sesle iş verme (Jarvis gibi): telefonun kendi konuşma tanıması, Türkçe. Ses Kovan'a gitmez, yalnız yazıya dönen metin gider.
const Tanima = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Tanima) {
  const mikrofon = $('#mikrofon');
  mikrofon.hidden = false;
  mikrofon.addEventListener('click', () => {
    const tanima = new Tanima();
    tanima.lang = 'tr-TR';
    tanima.interimResults = false;
    mikrofon.textContent = '…';
    tanima.onresult = (olay) => { const metin = olay.results[0][0].transcript; $('#tarif').value = `${$('#tarif').value} ${metin}`.trim(); };
    tanima.onerror = (olay) => hataGoster(`Ses alınamadı: ${olay.error}`);
    tanima.onend = () => { mikrofon.textContent = '🎤'; };
    tanima.start();
  });
}

for (const dugme of document.querySelectorAll('nav button')) {
  dugme.addEventListener('click', () => {
    for (const diger of document.querySelectorAll('nav button')) diger.setAttribute('aria-selected', String(diger === dugme));
    for (const ad of ['kararlar', 'isler', 'gozlem', 'yeni']) $(`#${ad}`).hidden = ad !== dugme.dataset.sekme;
    if (dugme.dataset.sekme === 'gozlem') yenile();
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
