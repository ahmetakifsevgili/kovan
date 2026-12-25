import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { git } from '../lib/ortak.mjs';
import { agacAc, agacKapat, baglantilariBul } from '../lib/agac.mjs';
import { yoneticiKur } from '../lib/yonetici.mjs';
import { panelKur, servisBaslat } from '../lib/sunucu.mjs';
import { beyinKur } from '../lib/beyin.mjs';
import { konseyeSor } from '../lib/konsey.mjs';

// Sahte işçi: gerçek bir alt süreç. İstemi stdin'den okur, günlüğe yazar, davranışını ortam değil
// argümanlar belirler. Böylece yöneticinin gerçek çalıştırma yolu (spawn, cwd, stdin) denenmiş olur.
const ISCI = `
const fs = require('node:fs');
const path = require('node:path');
const [gunluk, davranis] = process.argv.slice(2);
let istem = '';
process.stdin.on('data', (p) => { istem += p; });
process.stdin.on('end', () => {
  fs.appendFileSync(gunluk, JSON.stringify({ cwd: process.cwd(), istem }) + '\\n');
  const sayac = fs.readFileSync(gunluk, 'utf8').trim().split('\\n').length;
  if (davranis === 'yaz') fs.writeFileSync(path.join(process.cwd(), 'ozellik.txt'), 'tamam\\n');
  if (davranis === 'yanlis') fs.writeFileSync(path.join(process.cwd(), 'ozellik.txt'), 'yanlis\\n');
  if (davranis === 'ilk-yanlis') fs.writeFileSync(path.join(process.cwd(), 'ozellik.txt'), sayac === 1 ? 'yanlis\\n' : 'tamam\\n');
  if (davranis === 'canliya-yaz') fs.writeFileSync(path.join(process.cwd(), '.venv', 'bozuk'), 'x');
  if (davranis === 'onay') console.log('{"karar":"onay","notlar":["Temiz."]}');
  if (davranis === 'ret') console.log('{"karar":"ret","notlar":["Kabul ölçütü karşılanmamış."]}');
  if (davranis === 'cok') { fs.writeFileSync(path.join(process.cwd(), 'ozellik.txt'), 'tamam\\n'); }
  console.log('Özelliği ekledim.');
});`;

async function duzen(t, { yazarlar = [['codex', 'openai', 'yaz']], inceleyen = ['claude', 'anthropic', 'onay'], projeEk = {}, yonetici = {} } = {}) {
  const kok = await mkdtemp(join(tmpdir(), 'kovan-yonetici-'));
  t.after(() => rm(kok, { recursive: true, force: true }));
  const depo = join(kok, 'depo');
  await mkdir(join(depo, '.venv'), { recursive: true });
  await git(depo, 'init', '-q', '-b', 'main');
  await git(depo, 'config', 'user.email', 'test@example.com');
  await git(depo, 'config', 'user.name', 'Test');
  await writeFile(join(depo, '.gitignore'), '.venv\n');
  await writeFile(join(depo, '.venv', 'canli-paket'), 'canlı ortam, silinmemeli');
  await writeFile(join(depo, 'README.md'), '# depo\n');
  await git(depo, 'add', '-A');
  await git(depo, 'commit', '-qm', 'ilk');
  const betik = join(kok, 'isci.cjs');
  await writeFile(betik, ISCI);
  const gunluk = (ad) => join(kok, `${ad}.log`);
  const isci = ([ad, aile, davranis], roller) => ({ ad, aile, komut: process.execPath, args: [betik, gunluk(ad), davranis], roller });
  const test = `"${process.execPath}" -e "process.exit(require('fs').readFileSync('ozellik.txt','utf8').trim()==='tamam'?0:1)"`;
  const ayar = {
    kasa: join(kok, 'kasa'), klasor: 'Kovan', durum: join(kok, 'durum'),
    projeler: [{ ad: 'Deneme', yol: depo, test, linkDirs: ['.venv'], ...projeEk }],
    dusunen: [], isci: { enAzDiskGB: 0, enAzBellekGB: 0 },
    isciler: [...yazarlar.map((tanim) => isci(tanim, ['yazar'])), isci(inceleyen, ['inceleyen'])],
    yonetici: { enFazlaDeneme: 3, ...yonetici },
  };
  await beyinKur(ayar);
  const istemler = async (ad) => (await readFile(gunluk(ad), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((satir) => JSON.parse(satir));
  return { kok, depo, ayar, istemler };
}

const yer = async () => null;

test('iş sıraya girer, ayrı kopyada yazılır, test ve başka aileden inceleme geçer, karar kartıyla birleşir', async (t) => {
  const { depo, ayar, istemler } = await duzen(t);
  const y = yoneticiKur(ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz', kabul: 'test geçer' });
  const { baslatilan, bitis } = await y.tik();
  assert.equal(baslatilan, 1);
  await bitis;

  const kayit = await y.kuyruk.is(is.id);
  assert.equal(kayit.durum, 'karar');
  assert.equal(kayit.denemeler.length, 1);
  assert.deepEqual(kayit.denemeler[0].dosyalar, ['ozellik.txt']);
  const [yazim] = await istemler('codex');
  assert.match(yazim.istem, /Kabul ölçütü: test geçer/);
  assert.match(yazim.istem, /VERİ: proje bağlamı/);
  assert.notEqual(yazim.cwd, depo, 'yazar canlı projede değil, ayrı kopyada çalışır');
  assert.match((await istemler('claude'))[0].istem, /\+tamam/, 'inceleyici farkı görür');

  // Çalışma kopyası kapandı, canlı .venv yerinde, ana dal değişmedi.
  assert.deepEqual(await readdir(join(ayar.durum, 'agaclar')), []);
  assert.equal(await readFile(join(depo, '.venv', 'canli-paket'), 'utf8'), 'canlı ortam, silinmemeli');
  assert.equal((await git(depo, 'log', '--format=%s', 'main')).trim(), 'ilk');

  const [kart] = (await y.kuyruk.kartlar()).filter(({ durum }) => durum === 'acik');
  assert.equal(kart.tur, 'birlestir');
  await assert.rejects(y.kartCevapla(kart.id, 'duzelt'), /notla yaz/);
  const cevap = await y.kartCevapla(kart.id, 'birlestir');
  assert.match(cevap.cevap.sonuc, /Birleşti/);
  assert.equal(await readFile(join(depo, 'ozellik.txt'), 'utf8'), 'tamam\n');
  assert.equal((await y.kuyruk.is(is.id)).durum, 'birlesti');
  const sayfa = await readFile(join(ayar.kasa, 'Kovan', 'Projeler', 'Deneme.md'), 'utf8');
  assert.match(sayfa, /sahip onayladı, ana dala birleşti/);
  assert.match(sayfa, /testler ve claude incelemesi geçti/);
  assert.match(await readFile(join(ayar.kasa, 'AGENTS.md'), 'utf8'), /Sahibin yazdığı metni değiştirme/);
  assert.match(await readFile(join(ayar.kasa, 'Kovan', 'Bağlam haritası.md'), 'utf8'), /## Senden karar bekleyenler\n- Yok\./);
  await assert.rejects(y.kartCevapla(kart.id, 'birlestir'), /zaten cevaplandı/);
});

test('başarısız deneme aynı istemle tekrarlanmaz: neden eklenir, başka yazar seçilir, ders konseyden geçerse eklenir', async (t) => {
  const { ayar, istemler } = await duzen(t, { yazarlar: [['codex', 'openai', 'yanlis'], ['agy', 'google', 'yaz']] });
  ayar.dusunen = [{ ad: 'a' }, { ad: 'b' }];
  const sor = async (istem, dogrula) => ({ veri: dogrula({ ders: 'Dosya içeriğini kabul ölçütündeki metinle birebir yaz.' }) });
  const konsey = (gercekAyar, istem) => konseyeSor(gercekAyar, istem, { kurucu: () => async (_, dogrula) => ({ veri: dogrula({ oy: 'evet', gerekce: 'somut' }) }) });
  const y = yoneticiKur(ayar, { yer, sor, konsey });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' });
  await (await y.tik()).bitis;
  let kayit = await y.kuyruk.is(is.id);
  assert.equal(kayit.durum, 'bekliyor');
  assert.match(kayit.denemeler[0].neden, /Testler geçmedi/);
  await (await y.tik()).bitis;
  kayit = await y.kuyruk.is(is.id);
  assert.equal(kayit.durum, 'karar');
  assert.equal(kayit.denemeler[1].isci, 'agy', 'başarısız yazardan sonra başka yazar');
  assert.match((await istemler('agy'))[0].istem, /1 kez denendi ve olmadı[\s\S]*codex: Testler geçmedi/);
  assert.match(await readFile(join(ayar.kasa, 'Kovan', 'Dersler.md'), 'utf8'), /birebir yaz/);
});

test('deneme hakkı bitince iş takılır, sahibin notuyla yeniden denenir', async (t) => {
  const { ayar, istemler } = await duzen(t, { yazarlar: [['codex', 'openai', 'yanlis']], yonetici: { enFazlaDeneme: 2 } });
  const y = yoneticiKur(ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' });
  await (await y.tik()).bitis;
  await (await y.tik()).bitis;
  assert.equal((await y.kuyruk.is(is.id)).durum, 'takildi');
  const kart = (await y.kuyruk.kartlar()).find(({ tur }) => tur === 'takildi');
  assert.match(kart.metin, /1\. codex: Testler geçmedi/);
  await y.kartCevapla(kart.id, 'yeniden', 'Küçük harfle tamam yaz.');
  assert.equal((await y.kuyruk.is(is.id)).durum, 'bekliyor');
  await (await y.tik()).bitis;
  assert.match((await istemler('codex')).at(-1).istem, /Sahibin notları[\s\S]*Küçük harfle tamam yaz/);
  // Başarısız denemelerin boş dalları kalmaz.
  assert.equal((await git(ayar.projeler[0].yol, 'branch', '--list', 'kovan-is/*')).trim(), '');
});

test('inceleme reddederse iş bitmiş sayılmaz; aynı aileden inceleyici kabul edilmez', async (t) => {
  const red = await duzen(t, { inceleyen: ['claude', 'anthropic', 'ret'] });
  const y = yoneticiKur(red.ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'x' });
  await (await y.tik()).bitis;
  const kayit = await y.kuyruk.is(is.id);
  assert.equal(kayit.durum, 'bekliyor');
  assert.match(kayit.denemeler[0].neden, /claude incelemede reddetti/);
  assert.deepEqual(kayit.denemeler[0].notlar, ['Kabul ölçütü karşılanmamış.']);

  const ayni = await duzen(t, { inceleyen: ['codex2', 'openai', 'onay'] });
  const y2 = yoneticiKur(ayni.ayar, { yer });
  const is2 = await y2.isEkle({ proje: 'Deneme', tarif: 'x' });
  await (await y2.tik()).bitis;
  assert.match((await y2.kuyruk.is(is2.id)).denemeler[0].neden, /yazan kendi işini onaylayamaz/);
});

test('aynı anda iki iş farklı projelerde koşar, proje sınırı aşılmaz; yer yoksa iş ertelenir', async (t) => {
  const { kok, ayar } = await duzen(t);
  const ikinci = join(kok, 'depo2');
  await mkdir(ikinci);
  await git(ikinci, 'init', '-q', '-b', 'main');
  await git(ikinci, 'config', 'user.email', 'test@example.com');
  await git(ikinci, 'config', 'user.name', 'Test');
  await writeFile(join(ikinci, 'a.txt'), 'a');
  await git(ikinci, 'add', '-A');
  await git(ikinci, 'commit', '-qm', 'ilk');
  ayar.projeler.push({ ...ayar.projeler[0], ad: 'Ikinci', yol: ikinci, linkDirs: [] });
  const y = yoneticiKur(ayar, { yer });
  await y.isEkle({ proje: 'Deneme', tarif: 'bir' });
  await y.isEkle({ proje: 'Deneme', tarif: 'iki' });
  await y.isEkle({ proje: 'Ikinci', tarif: 'üç' });
  const { baslatilan, bitis } = await y.tik();
  assert.equal(baslatilan, 2, 'Deneme projesinde aynı anda bir iş, Ikinci projesinde bir iş');
  await bitis;
  const durumlar = (await y.kuyruk.isler()).map(({ durum }) => durum).sort();
  assert.deepEqual(durumlar, ['bekliyor', 'karar', 'karar']);

  const dolu = yoneticiKur(ayar, { yer: async () => 'Diskte yer az.' });
  await (await dolu.tik()).bitis;
  const bekleyen = (await dolu.kuyruk.isler()).find(({ durum }) => durum === 'bekliyor');
  assert.equal(bekleyen.erteleme, 'Diskte yer az.');
  assert.equal(bekleyen.denemeler.length, 0);
});

test('yarıda kalan iş (süreç öldü) bir sonraki turda yeniden sıraya girer', async (t) => {
  const { ayar } = await duzen(t);
  const y = yoneticiKur(ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'x' });
  await y.kuyruk.isGuncelle(is.id, (kayit) => { kayit.durum = 'calisiyor'; kayit.pid = 2 ** 22 + 12345; });
  const { baslatilan, bitis } = await y.tik();
  assert.equal(baslatilan, 1);
  await bitis;
  assert.equal((await y.kuyruk.is(is.id)).durum, 'karar');
});

test('çalışma kopyası kapanırken canlı klasöre giden bağlantı sökülür, canlı dosyalar silinmez', async (t) => {
  const { kok, depo } = await duzen(t);
  const canli = join(kok, 'canli-node-modules');
  await mkdir(join(canli, 'paket'), { recursive: true });
  await writeFile(join(canli, 'paket', 'index.js'), 'canlı');
  await symlink(canli, join(depo, 'node_modules'), 'junction');
  const agac = await agacAc({ depo, klasor: join(kok, 'agaclar', 'a'), dal: 'kovan-is/a', baglanacak: ['.venv', 'node_modules', 'yok'] });
  assert.deepEqual(agac.baglanan, ['.venv', 'node_modules']);
  // İç içe bir bağlantı da olsun: gezen kod bağlantının içine girmeden bulmalı.
  await mkdir(join(agac.klasor, 'alt'));
  await symlink(canli, join(agac.klasor, 'alt', 'gizli'), 'junction');
  assert.equal((await baglantilariBul(agac.klasor)).length, 3);
  const { kaldirilan } = await agacKapat({ depo, klasor: agac.klasor });
  assert.equal(kaldirilan.length, 3);
  assert.equal(await lstat(agac.klasor).catch(() => null), null);
  assert.equal(await readFile(join(canli, 'paket', 'index.js'), 'utf8'), 'canlı');
  assert.equal(await readFile(join(depo, '.venv', 'canli-paket'), 'utf8'), 'canlı ortam, silinmemeli');
  await assert.rejects(agacAc({ depo, klasor: join(kok, 'agaclar', 'b'), dal: 'kovan-is/b', baglanacak: ['../disari'] }), /Geçersiz bağlı klasör/);
});

test('panel: anahtarsız veri vermez, anahtarla durum, yeni iş ve karar alır', async (t) => {
  const { ayar } = await duzen(t);
  const y = yoneticiKur(ayar, { yer });
  const panel = panelKur(ayar, y, 'gizli-anahtar');
  await new Promise((coz) => panel.listen(0, '127.0.0.1', coz));
  const kapat = async () => {
    await new Promise((coz) => { panel.close(coz); panel.closeAllConnections(); });
    // Panelin dürttüğü son turun bitmesini bekle: klasör silinirken yazmasın.
    await y.tik();
    await Promise.allSettled([...y.calisan.values()]);
  };
  const adres = `http://127.0.0.1:${panel.address().port}`;
  const istek = (yol, { govde, anahtar = 'gizli-anahtar' } = {}) => fetch(`${adres}${yol}`, {
    method: govde ? 'POST' : 'GET', headers: { ...(anahtar ? { Authorization: `Bearer ${anahtar}` } : {}), 'Content-Type': 'application/json' },
    body: govde ? (typeof govde === 'string' ? govde : JSON.stringify(govde)) : undefined,
  });

  const sayfa = await fetch(`${adres}/`);
  assert.equal(sayfa.status, 200);
  assert.match(sayfa.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(await sayfa.text(), /Kovan/);
  assert.equal((await istek('/api/durum', { anahtar: null })).status, 401);
  assert.equal((await istek('/api/durum', { anahtar: 'yanlis-anahtar' })).status, 401);
  assert.equal((await fetch(`${adres}/../kovan.config.json`)).status, 404);

  assert.equal((await istek('/api/is', { govde: { proje: 'Yok', tarif: 'x' } })).status, 400);
  const yeni = await istek('/api/is', { govde: { proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' } });
  assert.equal(yeni.status, 201);
  const is = await yeni.json();
  assert.equal(is.durum, 'bekliyor');
  // Panel yöneticiyi hemen dürter. Turlar sıralı olduğu için bu tur onun ardından gelir ve işi ikinci kez başlatmaz.
  assert.equal((await y.tik()).baslatilan, 0);
  await Promise.allSettled([...y.calisan.values()]);

  const durum = await (await istek('/api/durum')).json();
  assert.deepEqual(durum.projeler, ['Deneme']);
  assert.equal(durum.isler[0].durum, 'karar');
  const [kart] = durum.kartlar;
  assert.equal(kart.tur, 'birlestir');
  assert.equal((await istek(`/api/kart/${kart.id}`, { govde: { cevap: 'olmayan' } })).status, 409);
  const karar = await istek(`/api/kart/${kart.id}`, { govde: { cevap: 'reddet', not: 'gerek yok' } });
  assert.equal(karar.status, 200);
  assert.equal((await karar.json()).cevap.sonuc, 'Reddedildi, dal silinmedi.');
  assert.equal((await istek('/api/is', { govde: 'x'.repeat(20_000) })).status, 413);
  assert.equal((await istek('/api/is', { govde: '{bozuk' })).status, 400);
  await kapat();
});

test('servis: tek komutla açılır, ikinci kez açılmaz, işi kendi başına yürütür', async (t) => {
  const { ayar } = await duzen(t);
  ayar.yonetici.dinle = [{ host: '127.0.0.1', port: 0 }];
  const satirlar = [];
  const y = yoneticiKur(ayar, { yer });
  const servis = await servisBaslat(ayar, { log: (satir) => satirlar.push(satir), aralikMs: 50, yonetici: y });
  assert.match(satirlar[0], /^Panel: http:\/\/127\.0\.0\.1:\d+\/#anahtar=/);
  await assert.rejects(servisBaslat(ayar, { log: () => {}, yonetici: y }), /zaten çalışıyor/);
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' });
  for (let bekle = 0; bekle < 100 && (await y.kuyruk.is(is.id)).durum !== 'karar'; bekle += 1) await new Promise((coz) => setTimeout(coz, 100));
  assert.equal((await y.kuyruk.is(is.id)).durum, 'karar');
  // Klasör silinmeden önce servis kapanmalı; kapanış süren işleri bekler ve kilidi kaldırır.
  await servis.dur();
  assert.equal(await lstat(join(ayar.durum, 'servis.kilit')).catch(() => null), null);
});

test('büyük iş hikâyelere bölünür; her hikâye bir öncekinin birleşmesini bekler; proje sayfasının durum bölgesi yenilenir', async (t) => {
  const { depo, ayar } = await duzen(t);
  const sor = async (istem, dogrula) => {
    assert.match(istem, /planlayıcısısın/);
    return { veri: dogrula({ hikayeler: [{ baslik: 'Dosyayı ekle', tarif: 'ozellik.txt dosyasına tamam yaz', kabul: 'test geçer' }, { baslik: 'Aynısını koru', tarif: 'ozellik.txt dosyasında tamam kalsın' }] }) };
  };
  const y = yoneticiKur(ayar, { yer, sor });
  const ust = await y.isEkle({ proje: 'Deneme', tarif: 'Büyük bir özellik', parcala: true });
  await (await y.tik()).bitis;
  const bolunen = await y.kuyruk.is(ust.id);
  assert.equal(bolunen.durum, 'parcalandi');
  const [birinci, ikinci] = await Promise.all(bolunen.cocuklar.map((id) => y.kuyruk.is(id)));
  assert.equal(birinci.baslik, '1/2 Dosyayı ekle');
  assert.equal(ikinci.bekle, birinci.id);

  await (await y.tik()).bitis;
  assert.equal((await y.kuyruk.is(birinci.id)).durum, 'karar');
  assert.equal((await y.kuyruk.is(ikinci.id)).durum, 'bekliyor', 'ikinci hikâye, birincisi birleşmeden başlamaz');
  assert.equal((await y.tik()).baslatilan, 0);
  const sayfa = await readFile(join(ayar.kasa, 'Kovan', 'Projeler', 'Deneme.md'), 'utf8');
  assert.match(sayfa, /<!-- agent:current-state:start -->\nDurum: 0 iş çalışıyor, 1 sırada, 1 kararını bekliyor, 0 birleşti\.\nEngel: Yok\nSıradaki: Sahip: Deneme: 1\/2 Dosyayı ekle hazır/);
  assert.match(sayfa, /2 hikâyeye bölündü · yazan: planlayıcı/);

  const kart = (await y.kuyruk.kartlar()).find(({ isId }) => isId === birinci.id);
  await y.kartCevapla(kart.id, 'birlestir');
  assert.equal(await readFile(join(depo, 'ozellik.txt'), 'utf8'), 'tamam\n');
  await (await y.tik()).bitis;
  const ikinciSon = await y.kuyruk.is(ikinci.id);
  // İkinci hikâye ancak birinci birleştikten sonra, güncel ana dalın üstünde başladı: sahte yazar aynı
  // dosyayı aynı içerikle yazınca değişiklik çıkmadı, yani dosya o kopyada zaten vardı.
  assert.equal(ikinciSon.denemeler.length, 1);
  assert.match(ikinciSon.denemeler[0].neden, /hiçbir dosya değişmedi/);
});

test('günlük deneme sınırı dolunca yeni iş başlamaz ve sahibe bir kez haber verilir; işçi ilgili kasa notunu bağlamda görür', async (t) => {
  const { ayar, istemler } = await duzen(t, { yonetici: { gunlukDenemeSiniri: 1 } });
  await writeFile(join(ayar.kasa, 'Toplantı.md'), '# Müşteri toplantısı\nozellik dosyası için karar: içerik küçük harfle tamam olacak.\n');
  const y = yoneticiKur(ayar, { yer });
  await y.isEkle({ proje: 'Deneme', tarif: 'ozellik dosyası içerik tamam' });
  await y.isEkle({ proje: 'Deneme', tarif: 'ikinci iş' });
  await (await y.tik()).bitis;
  assert.match((await istemler('codex'))[0].istem, /İlgili not: Toplantı\.md[\s\S]*küçük harfle tamam/);
  assert.equal((await y.tik()).baslatilan, 0);
  assert.equal((await y.tik()).baslatilan, 0);
  const bilgi = (await y.kuyruk.kartlar()).filter(({ tur }) => tur === 'bilgi');
  assert.equal(bilgi.length, 1);
  assert.match(bilgi[0].baslik, /iş sınırı doldu/);
});

test('gözlem: işçi başına deneme, başarı ve süre, son 24 saatin nedenleri; panelde anahtarla açılır', async (t) => {
  const { gozlemOzeti } = await import('../lib/sunucu.mjs');
  const simdi = new Date('2026-12-25T12:00:00Z');
  const deneme = (isci, sonuc, neden, saatOnce, dk) => ({ isci, sonuc, neden, baslangic: new Date(+simdi - saatOnce * 3_600_000).toISOString(), bitis: new Date(+simdi - saatOnce * 3_600_000 + dk * 60_000).toISOString() });
  const isler = [
    { proje: 'A', durum: 'birlesti', denemeler: [deneme('codex', 'olmadi', 'Testler geçmedi: x', 2, 10), deneme('claude', 'gecti', '', 1, 20)] },
    { proje: 'A', durum: 'bekliyor', denemeler: [deneme('codex', 'olmadi', 'Testler geçmedi: y', 30, 5)] },
    { proje: 'B', durum: 'karar', denemeler: [deneme('codex', 'gecti', '', 3, 15)] },
  ];
  const g = gozlemOzeti(isler, { simdi, sinir: 40 });
  assert.deepEqual(g.son24, { deneme: 3, gecti: 2, sinir: 40 });
  assert.deepEqual(g.isciler[0], { ad: 'codex', deneme: 3, gecti: 1, oran: 33, ortSureDk: 10 });
  assert.deepEqual(g.nedenler, [{ neden: 'Testler geçmedi', sayi: 1 }]);
  assert.deepEqual(g.projeler, [{ proje: 'A', birlesti: 1, acik: 1 }, { proje: 'B', birlesti: 0, acik: 1 }]);

  const { ayar } = await duzen(t);
  const y = yoneticiKur(ayar, { yer });
  const panel = panelKur(ayar, y, 'a');
  await new Promise((coz) => panel.listen(0, '127.0.0.1', coz));
  const adres = `http://127.0.0.1:${panel.address().port}/api/gozlem`;
  assert.equal((await fetch(adres)).status, 401);
  const cevap = await (await fetch(adres, { headers: { Authorization: 'Bearer a' } })).json();
  assert.equal(cevap.son24.sinir, 40);
  await new Promise((coz) => { panel.close(coz); panel.closeAllConnections(); });
});

test('kanıt: projenin kanıt komutu dosya bırakır, karta eklenir, panel yalnız anahtarla ve yalnız o işin klasöründen verir', async (t) => {
  const kanit = `"${process.execPath}" -e "const fs=require('fs');const p=require('path');fs.writeFileSync(p.join(process.env.KOVAN_KANIT,'ekran.png'),Buffer.from([137,80,78,71]));fs.writeFileSync(p.join(process.env.KOVAN_KANIT,'rapor.txt'),'testler geçti');fs.writeFileSync(p.join(process.env.KOVAN_KANIT,'gizli.sh'),'x')"`;
  const { ayar } = await duzen(t, { projeEk: { kanit } });
  const y = yoneticiKur(ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' });
  await (await y.tik()).bitis;
  const kart = (await y.kuyruk.kartlar()).find(({ tur }) => tur === 'birlestir');
  assert.deepEqual(kart.veri.kanit, { sira: 1, dosyalar: ['ekran.png', 'rapor.txt'] });
  assert.match(kart.metin, /Kanıt: 2 dosya/);

  const panel = panelKur(ayar, y, 'gizli-anahtar');
  await new Promise((coz) => panel.listen(0, '127.0.0.1', coz));
  const adres = `http://127.0.0.1:${panel.address().port}`;
  const al = (yol, anahtar = 'gizli-anahtar') => fetch(`${adres}${yol}`, { headers: anahtar ? { Authorization: `Bearer ${anahtar}` } : {} });
  try {
    assert.equal((await al(`/api/kanit/${is.id}/1/ekran.png`, null)).status, 401);
    const resim = await al(`/api/kanit/${is.id}/1/ekran.png`);
    assert.equal(resim.status, 200);
    assert.equal(resim.headers.get('content-type'), 'image/png');
    assert.equal((await al(`/api/kanit/${is.id}/1/rapor.txt`).then((cevap) => cevap.text())), 'testler geçti');
    assert.equal((await al(`/api/kanit/${is.id}/1/gizli.sh`)).status, 404);
    assert.equal((await al(`/api/kanit/is-olmayan-abc/1/ekran.png`)).status, 404);
    assert.equal((await al(`/api/kanit/${is.id}/1/..%2F..%2Fsunucu.json`)).status, 404);
    assert.match(resim.headers.get('content-security-policy'), /media-src 'self' blob:/);
  } finally {
    await new Promise((coz) => { panel.close(coz); panel.closeAllConnections(); });
  }
});

test('birleştirmede ana dal değişip çakışırsa iş takılmaz, notla güncel ana dalın üzerinde yeniden yapılır', async (t) => {
  const { depo, ayar, istemler } = await duzen(t);
  const y = yoneticiKur(ayar, { yer });
  const is = await y.isEkle({ proje: 'Deneme', tarif: 'ozellik.txt dosyasına tamam yaz' });
  await (await y.tik()).bitis;
  // İş beklerken sahip ana dalda aynı dosyayı başka içerikle kaydetti.
  await writeFile(join(depo, 'ozellik.txt'), 'sahibin sürümü\n');
  await git(depo, 'add', '-A');
  await git(depo, 'commit', '-qm', 'sahip');
  const kart = (await y.kuyruk.kartlar()).find(({ tur }) => tur === 'birlestir');
  const kapanan = await y.kartCevapla(kart.id, 'birlestir');
  assert.match(kapanan.cevap.sonuc, /çakıştı/);
  const kayit = await y.kuyruk.is(is.id);
  assert.equal(kayit.durum, 'bekliyor');
  assert.equal(kayit.denemeler.at(-1).sonuc, 'cakisti');
  assert.equal((await git(depo, 'status', '--porcelain')).trim(), '');
  assert.equal((await git(depo, 'log', '-1', '--format=%s')).trim(), 'sahip');
  await (await y.tik()).bitis;
  assert.match((await istemler('codex')).at(-1).istem, /ana dalın üzerinde yeniden yap/);
});
