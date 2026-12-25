import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { benzer, git, sirGizle } from '../lib/ortak.mjs';
import { blokYaz, dersleriGuncelle, dersOku, istekEkle, istekleriOku } from '../lib/kasa.mjs';
import { jsonAyikla, kotaOku, modelKur } from '../lib/model.mjs';
import { mesajlar, oturumlariTopla } from '../lib/oturum.mjs';
import { acikNoktalar } from '../lib/sinyal.mjs';
import { asilNeden } from '../lib/is.mjs';
import { yerVarMi } from '../lib/kaynak.mjs';
import { planDogrula, tur as gercekTur } from '../lib/tur.mjs';

const tur = (ayar, secenek) => gercekTur(ayar, { yer: async () => null, ...secenek });

async function duzen(t) {
  const kok = await mkdtemp(join(tmpdir(), 'kovan-test-'));
  t.after(() => rm(kok, { recursive: true, force: true }));
  const depo = join(kok, 'depo');
  await mkdir(join(depo, 'docs'), { recursive: true });
  await git(depo, 'init', '-q', '-b', 'main');
  await git(depo, 'config', 'user.email', 'test@example.com');
  await git(depo, 'config', 'user.name', 'Test');
  await writeFile(join(depo, '.gitignore'), '.venv\n');
  await writeFile(join(depo, 'zs-kit.json'), '{"linkDirs":[".venv"]}');
  await writeFile(join(depo, 'docs', 'kalite.md'), 'tamam\n| kaynak | Açık: kurum adı yanlış |\n');
  await git(depo, 'add', '-A');
  await git(depo, 'commit', '-qm', 'ilk');
  const ayar = {
    kasa: join(kok, 'kasa'), klasor: 'Kovan', durum: join(kok, 'durum'),
    projeler: [{ ad: 'Kadrom', yol: depo, isaretler: [{ tur: 'esles', dosya: 'docs/kalite.md', metin: 'Açık:' }] }],
    oturumlar: { claude: join(kok, 'oturum') }, dusunen: [], isci: { zsRun: join(kok, 'kit', 'bin', 'zs-run.mjs'), sureDk: 1 },
  };
  return { kok, depo, ayar };
}

const is = (ek = {}) => ({ proje: 'Kadrom', baslik: 'Kurum adını düzelt', neden: 'İlanlarda yanlış kurum görünüyor.', tarif: 'Kurumu başlıktan al.', kabul: 'Yeni test geçer.', risk: 'small', dersler: [], istek: null, ...ek });

function sahteModel(planIs, sayac = { plan: 0, istemler: [] }) {
  const sor = async (istem, dogrula) => {
    sayac.istemler.push(istem);
    if (istem.includes('"dersler":[{"ders"')) return { veri: dogrula({ dersler: [{ ders: 'Uzun altyapı anlatma, önce sonucu söyle.', proje: 'genel' }] }) };
    sayac.plan += 1;
    return { veri: dogrula({ harita: [{ proje: 'Kadrom', durum: 'Kurum adı sorunu açık.', siradaki: 'Kurum adını düzelt.' }], is: planIs, sorular: ['Sunucuyu alalım mı?'] }) };
  };
  return { sor, sayac };
}

// zs-run'ın yaptığını taklit eder: ayrı çalışma klasörü açar, dosya değiştirir, koşu klasörünü stderr'e yazar.
const sahteIsci = (kok, depo, kayit = {}, kod = 0) => async (komut, args) => {
  Object.assign(kayit, { args, girdi: JSON.parse(await readFile(args[args.indexOf('--input') + 1], 'utf8')) });
  const agac = join(kok, 'agaclar', 'run-1');
  await git(depo, 'worktree', 'add', '-q', '--detach', agac);
  await writeFile(join(agac, 'yeni.txt'), 'x');
  await mkdir(join(agac, '.venv'));
  await writeFile(join(agac, '.venv', 'paket'), 'x');
  const kosu = join(kok, 'kit', 'runs', '20261224-020000');
  await mkdir(kosu, { recursive: true });
  await writeFile(join(kosu, 'decision.json'), '{"runId":"run-1"}');
  return { kod, cikti: '', hata: `codex-sol: seçildi\n${kosu}\n${kod ? 'Flutter başlamadı\n' : ''}` };
};

test('gece turu: öğrenir, haritayı yazar, işi ayrı dala koyar, sonra susar', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  await mkdir(join(kok, 'oturum'));
  await writeFile(join(kok, 'oturum', 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), cwd: depo, message: { role: 'user', content: 'çok uzun anlatma' } }));
  const { sor, sayac } = sahteModel(is());
  const kayit = {};
  const ilk = await tur(ayar, { sor, kos: sahteIsci(kok, depo, kayit) });
  assert.match(ilk.mesaj, /Kadrom: Kurum adını düzelt\.\*\* İlanlarda yanlış kurum/);
  assert.match(ilk.mesaj, /1 dosya değişti/);
  assert.match(ilk.mesaj, /1\. Sunucuyu alalım mı\?/);
  assert.match(ilk.mesaj, /önce sonucu söyle/);
  assert.ok(kayit.args.includes('--worktree'));
  assert.match(kayit.girdi.task, /Kabul ölçütü: Yeni test geçer/);
  assert.match(sayac.istemler[1], /Açık: kurum adı yanlış/);
  const dal = /`(kovan\/[^`]+)`/.exec(ilk.mesaj)[1];
  assert.equal((await git(depo, 'diff', '--name-only', `main...${dal}`)).trim(), 'yeni.txt');
  assert.equal((await git(depo, 'log', '--format=%s', 'main')).trim(), 'ilk');
  assert.match(await readFile(join(ayar.kasa, 'Kovan', 'Şu an.md'), 'utf8'), /## Kadrom\nKurum adı sorunu açık\./);
  // İş yapıldıysa sırada başkası olabilir: bir kez daha bakılır, yeni iş çıkmazsa susulur.
  const ikinci = await tur(ayar, { sor });
  assert.match(ikinci.mesaj, /Yapmaya değer yeni bir iş çıkmadı/);
  assert.match(ikinci.mesaj, /Bakmanı bekleyen dallar/);
  assert.doesNotMatch(ikinci.mesaj, /Sunucuyu alalım mı/);
  assert.equal((await tur(ayar, { sor })).sessiz, true);
  assert.equal(sayac.plan, 2);
});

test('aynı iş ikinci kez yapılmaz, sahibin isteği ise yapılır ve kapanır', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  await mkdir(ayar.durum);
  await writeFile(join(ayar.durum, 'durum.json'), JSON.stringify({ gecmis: [{ tarih: '2026-12-20', proje: 'Kadrom', baslik: 'Kurum adını düzelt', sonuc: 'olmadi' }] }));
  const kos = sahteIsci(kok, depo);
  assert.match((await tur(ayar, { sor: sahteModel(is()).sor, kos })).mesaj, /yeni bir iş çıkmadı/i);
  await istekEkle(ayar, 'kurum adını düzelt');
  assert.match((await tur(ayar, { sor: sahteModel(is({ istek: 'kurum adını düzelt' })).sor, kos })).mesaj, /Dal: `kovan/);
  assert.deepEqual(await istekleriOku(ayar), []);
});

test('işçi başarısızsa neden yazılır, dal açılmaz; kota yoksa iş ertelenir ve yeniden denenir', async (t) => {
  const { depo, ayar } = await duzen(t);
  const { sor, sayac } = sahteModel(is());
  const kota = await tur(ayar, { sor, kos: async () => ({ kod: 3, cikti: '', hata: 'kota' }) });
  assert.match(kota.mesaj, /ertelendi/);
  const bozuk = await tur(ayar, { sor, kos: async () => ({ kod: 1, cikti: '', hata: 'x\nTest kapısı reddetti\n' }) });
  assert.match(bozuk.mesaj, /olmadı\. Test kapısı reddetti/);
  assert.equal(sayac.plan, 2);
  assert.equal((await git(depo, 'branch', '--list', 'kovan/*')).trim(), '');
});

test('testi geçemeyen kod ayrı bir yarım dalda saklanır', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  const { mesaj } = await tur(ayar, { sor: sahteModel(is()).sor, kos: sahteIsci(kok, depo, {}, 1) });
  assert.match(mesaj, /yarım kaldı\. Flutter başlamadı/);
  assert.match(mesaj, /bu haliyle birleştirme/);
  const dal = /`(kovan-yarim\/[^`]+)`/.exec(mesaj)[1];
  assert.match(await git(depo, 'log', '-1', '--format=%B', dal), /DOĞRULANMADI/);
});

test('neden, son günlük satırından değil reddeden denetimden okunur; ileri giden denemenin kodu saklanır', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  const denetim = (node, verdict, message) => ({ execution: { node }, message: JSON.stringify({ diagnostic: { message }, signals: { verdict } }) });
  const ilk = { runId: 'run-1', terminalResult: { context: { recorded: [{ message: 'kapanış hatası' }], verifiers: [denetim('setup', 'accepted', 'x'), denetim('tests', 'rejected', '[tests]\nDeğişken bulunamadı.\n')] } } };
  const ikinci = { runId: 'run-2', terminalResult: { context: { recorded: [{ message: 'kota bitti' }], verifiers: [denetim('setup', 'accepted', 'x')] } } };
  assert.equal(asilNeden([ilk, ikinci]), 'tests geçmedi: Değişken bulunamadı.');
  assert.equal(asilNeden([ikinci]), 'kota bitti');
  const kos = async () => {
    let hata = '';
    for (const kosu of [ilk, ikinci]) {
      const agac = join(kok, 'agaclar', kosu.runId);
      await git(depo, 'worktree', 'add', '-q', '--detach', agac);
      await writeFile(join(agac, `${kosu.runId}.txt`), 'x');
      const klasor = join(kok, 'kit', 'runs', kosu.runId);
      await mkdir(klasor, { recursive: true });
      await writeFile(join(klasor, 'decision.json'), JSON.stringify(kosu));
      hata += `${klasor}\n`;
    }
    return { kod: 1, cikti: '', hata: `${hata}Öğrenme adayı kaydedilemedi: zaman aşımı\n` };
  };
  const { mesaj } = await tur(ayar, { sor: sahteModel(is()).sor, kos });
  assert.match(mesaj, /yarım kaldı\. tests geçmedi: Değişken bulunamadı/);
  const dal = /`(kovan-yarim\/[^`]+)`/.exec(mesaj)[1];
  assert.equal((await git(depo, 'diff', '--name-only', `main...${dal}`)).trim(), 'run-1.txt');
});

test('işçi bağlı canlı klasöre yazarsa iş hazır sayılmaz', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  await mkdir(join(depo, '.venv', '__pycache__'), { recursive: true });
  await writeFile(join(depo, '.venv', 'paket.py'), 'eski');
  const isci = sahteIsci(kok, depo);
  const { mesaj } = await tur(ayar, { sor: sahteModel(is()).sor, kos: async (...args) => {
    await writeFile(join(depo, '.venv', 'paket.py'), 'bozuldu');
    return isci(...args);
  } });
  assert.match(mesaj, /yarım kaldı\. İş sırasında canlı klasör değişti: \.venv/);
});

test('disk ya da bellek azsa işçi çağrılmaz, iş ertelenir', async (t) => {
  const { depo, ayar } = await duzen(t);
  const proje = { yol: depo };
  const bol = async () => 50;
  assert.equal(await yerVarMi(ayar, proje, { disk: bol, bellek: bol }), null);
  assert.match(await yerVarMi(ayar, proje, { disk: async () => 0, bellek: bol }), /Diskte yer az/);
  assert.match(await yerVarMi(ayar, proje, { disk: bol, bellek: async () => 1 }), /Bellek az/);
  const { mesaj } = await tur(ayar, { sor: sahteModel(is()).sor, yer: async () => 'Bellek az.', kos: () => assert.fail('işçi çağrıldı') });
  assert.match(mesaj, /ertelendi\. Bellek az/);
});

test('bak komutu iş yaptırmaz ve ardından gelen gece turunu susturmaz', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  const sonuc = await tur(ayar, { isVar: false, sor: sahteModel(is()).sor, kos: () => assert.fail('işçi çağrıldı') });
  assert.match(sonuc.mesaj, /Sıradaki iş, Kadrom/);
  assert.match((await tur(ayar, { sor: sahteModel(is()).sor, kos: sahteIsci(kok, depo) })).mesaj, /Dal: `kovan/);
});

test('sahibin cevabı karar olarak saklanır ve istek listesinden düşer', async (t) => {
  const { ayar } = await duzen(t);
  await istekEkle(ayar, '1. evet alalım');
  const istemler = [];
  const sor = async (istem, dogrula) => {
    istemler.push(istem);
    return { model: 'sahte', veri: dogrula({ harita: [], is: null, sorular: [], cevaplar: ['1. evet alalım', 'uydurma'] }) };
  };
  await tur(ayar, { sor });
  assert.deepEqual(await istekleriOku(ayar), []);
  await tur(ayar, { sor });
  assert.match(istemler[1], /\d: 1\. evet alalım/);
  assert.doesNotMatch(istemler[1], /uydurma/);
});

test('tur iş sırasında kesilirse sahibin kararı durur ve iş yeniden seçilir', async (t) => {
  const { kok, depo, ayar } = await duzen(t);
  await istekEkle(ayar, 'evet, sunucuyu alalım');
  const plan = { harita: [], is: is(), sorular: [], cevaplar: ['evet, sunucuyu alalım'] };
  const sor = async (istem, dogrula) => ({ model: 'sahte', veri: dogrula(structuredClone(plan)) });
  let kopya;
  const durumYolu = join(ayar.durum, 'durum.json');
  // İşçi çalışırken diskte ne varsa, o anda elektrik kesilse geriye o kalır.
  await tur(ayar, { sor, kos: async () => { kopya = await readFile(durumYolu, 'utf8'); return { kod: 1, cikti: '', hata: 'x' }; } });
  assert.equal(JSON.parse(kopya).kararlar[0].karar, 'evet, sunucuyu alalım');
  await writeFile(durumYolu, kopya);
  const { mesaj } = await tur(ayar, { sor, kos: sahteIsci(kok, depo) });
  assert.match(mesaj, /işi sürerken kesilmiş/);
  assert.match(mesaj, /Dal: `kovan\//);
});

test('bozuk durum dosyasında yedekten sürer; sonucu belirsiz işin klasörüne dokunmaz', async (t) => {
  const { depo, ayar } = await duzen(t);
  const kos = async () => ({ kod: 5, cikti: '', hata: '' });
  assert.match((await tur(ayar, { sor: sahteModel(is()).sor, kos })).mesaj, /arkada sürüyor olabilir/);
  assert.equal((await git(depo, 'branch', '--list', 'kovan*')).trim(), '');
  await writeFile(join(ayar.durum, 'durum.json'), '');
  const { mesaj } = await tur(ayar, { sor: sahteModel(is()).sor, kos: () => assert.fail('aynı iş yeniden çalıştı') });
  assert.match(mesaj, /yedeğinden devam/);
});

test('bakılmamış üç dal varken yeni iş üretilmez', async (t) => {
  const { depo, ayar } = await duzen(t);
  await mkdir(ayar.durum);
  await git(depo, 'checkout', '-q', '-b', 'ayri');
  await git(depo, 'commit', '-q', '--allow-empty', '-m', 'ayri');
  const uc = (await git(depo, 'rev-parse', 'HEAD')).trim();
  await git(depo, 'checkout', '-q', 'main');
  const gecmis = ['bir', 'iki', 'üç'].map((baslik) => ({ tarih: '2026-12-20', proje: 'Kadrom', baslik, sonuc: 'hazir', dal: baslik, uc }));
  await writeFile(join(ayar.durum, 'durum.json'), JSON.stringify({ gecmis }));
  const sonuc = await tur(ayar, { sor: sahteModel(is()).sor, kos: () => assert.fail('işçi çağrıldı') });
  assert.match(sonuc.mesaj, /- üç: `üç`/);
});

test('yarıda kalan turun kilidi devralınır, süren turunkine dokunulmaz', async (t) => {
  const { ayar } = await duzen(t);
  await mkdir(ayar.durum);
  const kilit = join(ayar.durum, 'kilit');
  const { sor } = sahteModel(null);
  await writeFile(kilit, String(process.pid));
  await assert.rejects(tur(ayar, { sor }), /Başka bir tur çalışıyor/);
  const olu = spawnSync(process.execPath, ['-e', '']).pid;
  await writeFile(kilit, String(olu));
  assert.equal((await tur(ayar, { sor })).sessiz, false);
});

test('aynı günün ikinci mesajı ilkini silmez', async (t) => {
  const { ayar } = await duzen(t);
  await tur(ayar, { sor: sahteModel(null).sor });
  await istekEkle(ayar, 'başka bir şey');
  await tur(ayar, { sor: sahteModel(null).sor });
  const [ad] = await readdir(join(ayar.kasa, 'Kovan', 'Sabah'));
  assert.match(await readFile(join(ayar.kasa, 'Kovan', 'Sabah', ad), 'utf8'), /---[\s\S]*Sunucuyu alalım mı/);
});

test('model hatası mesajda görünür ve aynı iz bir sonraki turda yeniden denenir', async (t) => {
  const { ayar } = await duzen(t);
  const bozuk = await tur(ayar, { sor: async () => { throw new Error('kota bitti'); } });
  assert.match(bozuk.mesaj, /Plan çıkarılamadı: kota bitti/);
  assert.equal((await tur(ayar, { isVar: false, sor: sahteModel(null).sor })).sessiz, false);
});

test('ders: benzeri eklenmez, 30 gün kullanılmayan arşive gider, sahibin notu kalır', async (t) => {
  const { ayar } = await duzen(t);
  const dosya = join(ayar.kasa, 'Kovan', 'Dersler.md');
  const gunler = (sayi) => new Date(Date.UTC(2026, 10, 1 + sayi, 12));
  await dersleriGuncelle(ayar, [{ ders: 'Testleri pytest ile koş', proje: 'Kadrom' }, { ders: 'Cevabı kısa yaz', proje: 'genel' }], [], gunler(0));
  await writeFile(dosya, `${await readFile(dosya, 'utf8')}\nBenim notum\n`);
  const { eklenen } = await dersleriGuncelle(ayar, [{ ders: 'testleri pytest ile koş.', proje: 'Kadrom' }], [], gunler(20));
  assert.equal(eklenen.length, 0);
  await dersleriGuncelle(ayar, [], [], gunler(40));
  const metin = await readFile(dosya, 'utf8');
  assert.deepEqual(dersOku(metin).map(({ yazi }) => yazi), ['Testleri pytest ile koş']);
  assert.match(metin, /Benim notum/);
  assert.match(await readFile(join(ayar.kasa, 'Kovan', 'Dersler arşivi.md'), 'utf8'), /Cevabı kısa yaz/);
});

test('blok, dosyadaki elle yazılmış bölümü korur', () => {
  const ilk = blokYaz('# Notlarım\nelle yazdım\n', 'A', 'Şu an');
  const son = blokYaz(ilk, 'B', 'Şu an');
  assert.match(son, /elle yazdım/);
  assert.doesNotMatch(son, /\nA\n/);
});

test('oturum: Claude ve Codex biçimi okunur, araç çıktısı ve sır girmez', async (t) => {
  const { kok, ayar } = await duzen(t);
  const an = '2026-12-24T01:00:00Z';
  const satirlar = [
    { type: 'user', timestamp: an, cwd: 'D:/x', message: { role: 'user', content: 'anahtar sk-abcdefghijklmnopqrstuv' } },
    { type: 'user', timestamp: an, message: { role: 'user', content: [{ type: 'tool_result', content: 'uzun çıktı' }] } },
    { type: 'user', timestamp: an, message: { role: 'user', content: '<system-reminder>x</system-reminder>' } },
    { type: 'response_item', timestamp: an, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'codex sözü' }] } },
    { type: 'user', timestamp: '2026-12-20T01:00:00Z', message: { role: 'user', content: 'eski' } },
  ].map((kayit) => JSON.stringify(kayit)).join('\n');
  assert.deepEqual(mesajlar(satirlar, Date.parse('2026-12-23')).liste.map(({ yazi }) => yazi), ['anahtar sk-abcdefghijklmnopqrstuv', 'codex sözü']);
  await mkdir(join(kok, 'oturum'));
  await writeFile(join(kok, 'oturum', 'a.jsonl'), satirlar);
  await writeFile(join(kok, 'oturum', 'isci.jsonl'), `${JSON.stringify({ type: 'session_meta', timestamp: an, payload: { originator: 'codex_exec' } })}\n${satirlar}`);
  const [metin, ...fazla] = await oturumlariTopla(ayar, Date.parse('2026-12-23'));
  assert.equal(fazla.length, 0);
  assert.match(metin, /\[gizlendi\]/);
  assert.doesNotMatch(metin, /sk-abc/);
});

test('model: kotası dolu olan atlanır, bozuk cevapta sıradakine geçilir', async () => {
  const kota = 'codex: 5h=0% | weekly=96% | reset=03:19 | status=SKIP | wreset=N/A\nclaude: 5h=5% | weekly=20% | reset=03:19 | status=OK | wreset=N/A\nagy: 5h=5% | weekly=20% | reset=N/A | status=OK';
  assert.equal(kotaOku(kota).codex.durum, 'SKIP');
  const cagri = [];
  const kos = async (komut) => {
    cagri.push(komut);
    return { kod: 0, hata: '', cikti: komut === 'kota' ? kota : komut === 'claude' ? 'üzgünüm' : '```json\n{"a":1}\n```' };
  };
  const sor = modelKur({ kotaKomutu: 'kota', dusunen: ['codex', 'claude', 'agy'].map((ad) => ({ ad, kota: ad, komut: ad, args: [] })) }, { kos });
  assert.deepEqual(await sor('x', (veri) => veri), { model: 'agy', atlanan: ['codex: kota SKIP', 'claude: Model JSON döndürmedi'], veri: { a: 1 } });
  assert.deepEqual(cagri, ['kota', 'claude', 'agy']);
});

test('işçi klasörlerindeki oturumlardan ders çıkmaz', async (t) => {
  const { kok, ayar } = await duzen(t);
  await mkdir(join(kok, 'oturum'));
  const satir = (cwd) => JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), cwd, message: { role: 'user', content: 'alıntı 20 karakter olsun' } });
  await writeFile(join(kok, 'oturum', 'a.jsonl'), satir('D:\\devhome\\agent-raw\\iş'));
  await writeFile(join(kok, 'oturum', 'b.jsonl'), satir('D:/devhome/zeroshot/state-worktrees/1'));
  await writeFile(join(kok, 'oturum', 'c.jsonl'), satir('D:/Orka.worktrees/demo'));
  const sonuc = await oturumlariTopla({ ...ayar, oturumHaric: ['D:/devhome/agent-raw'] }, 0);
  assert.equal(sonuc.length, 1);
  assert.match(sonuc[0], /Orka\.worktrees/);
});

test('konsey isteminden ders çıkmaz, konseyden söz eden sahibin mesajı kalır', () => {
  const satir = (content, timestamp) => JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content } });
  const yeni = '2026-12-24T10:00:00Z';
  const sonra = Date.parse('2026-12-24T00:00:00Z');
  const konsey = satir('Sen bağımsız konsey üyesisin.', '2026-12-23T10:00:00Z');
  assert.equal(mesajlar(`${konsey}\n${satir('Kararını yaz.', yeni)}`, sonra).liste.length, 0);
  assert.equal(mesajlar(satir('Aşağıda diğer konsey üyelerinin görüşleri var.', yeni), sonra).liste.length, 0);
  assert.equal(mesajlar(satir('konsey üyelerine sormadan yap', yeni), sonra).liste.length, 1);
});

test('küçük parçalar', () => {
  assert.deepEqual(jsonAyikla('önce {"a":{"b":2}} sonra'), { a: { b: 2 } });
  assert.equal(acikNoktalar('## Açık noktalar\n\n- Canlı denenmedi.\n\n## Papercut\n- x'), '- Canlı denenmedi.');
  assert.equal(acikNoktalar('## Açık noktalar\n\n- Yok.\n'), '');
  assert.ok(benzer('quota zaman aşımı üst sınırını kaldır', 'Kota zaman aşımı üst sınırını kaldır'));
  assert.ok(!benzer('Kurum adını düzelt', 'Telefon bildirimi ekle'));
  assert.match(sirGizle('api_key: abcdef123456'), /\[gizlendi\]/);
  assert.equal(sirGizle('Authorization: Bearer abcDEF123456.xyz-789'), 'Authorization: Bearer [gizlendi]');
  assert.equal(sirGizle('postgres://kadrom:gizli@localhost:5432/db'), 'postgres://[gizlendi]@localhost:5432/db');
  assert.equal(sirGizle('TR33 0006 1005 1978 6457 8413 26 hesabı'), '[gizlendi] hesabı');
  assert.equal(sirGizle('kimlik 10000000146, ilan 12345678901'), 'kimlik [gizlendi], ilan 12345678901');
  assert.equal(sirGizle('yaz: ali.v@outlook.com ya da 0532 123 45 67, 2026-12-24'), 'yaz: [gizlendi] ya da [gizlendi], 2026-12-24');
  assert.throws(() => planDogrula({ harita: [], is: is({ proje: 'Başka' }) }, [{ ad: 'Kadrom' }]), /bilinmeyen/);
  assert.doesNotMatch(planDogrula({ harita: [], is: is({ baslik: 'x" & del %A%' }) }, [{ ad: 'Kadrom' }]).is.baslik, /["&%]/);
});
