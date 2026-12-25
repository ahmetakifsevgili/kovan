import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { avenoxMakbuz, avenoxV3, baglamOku, beyinKur } from '../lib/beyin.mjs';

// Avenox V3 köprüsü: kasada beyin.py varsa onun context ve receipt komutları kullanılır.
// Gerçek Python yerine çağrıları kaydeden sahte bir çalıştırıcı kullanılır.
async function kasaKur(t, { v3 = true } = {}) {
  const kasa = await mkdtemp(join(tmpdir(), 'kovan-avenox-'));
  t.after(() => rm(kasa, { recursive: true, force: true }));
  if (v3) {
    await writeFile(join(kasa, 'beyin.py'), '# avenox');
    await writeFile(join(kasa, '.beyin-runtime.json'), '{}');
  }
  await mkdir(join(kasa, 'notlar'), { recursive: true });
  await writeFile(join(kasa, 'notlar', 'panel.md'), 'Kovan paneli tailscale ile açılacak, panel kararı verildi.');
  const ayar = { kasa, klasor: 'Kovan', projeler: [{ ad: 'Deneme' }] };
  await beyinKur(ayar);
  return ayar;
}

const sahte = (cevaplar) => {
  const cagrilar = [];
  const calistirici = async (komut, args, secenek) => {
    cagrilar.push({ komut, args, cwd: secenek?.cwd });
    if (args.includes('--version')) return { kod: 0, cikti: 'Python 3.12', hata: '' };
    const alt = args[args.indexOf('beyin.py') + 1];
    return { kod: 0, cikti: JSON.stringify(cevaplar[alt]?.(args) ?? {}), hata: '' };
  };
  return { calistirici, cagrilar };
};

test('avenox V3 varsa bağlamdaki ilgili notlar onun kaynaklı kayıtlarından gelir', async (t) => {
  const ayar = await kasaKur(t);
  const { calistirici, cagrilar } = sahte({
    context: (args) => (args.includes('--project')
      ? { records: [] }
      : { records: [{ source: 'Projeler/panel.md', kind: 'decision', status: 'open', text: 'Panel Tailscale ile açılır.' }] }),
  });
  const baglam = await baglamOku(ayar, 'Deneme', { sorgu: 'panel tailscale', calistirici });
  assert.match(baglam, /## Beyin kaydı: Projeler\/panel\.md \(decision, open\)\nPanel Tailscale ile açılır\./);
  assert.doesNotMatch(baglam, /İlgili not:/);
  const sorgular = cagrilar.filter(({ args }) => args.includes('context'));
  assert.equal(sorgular.length, 2);
  assert.ok(sorgular[0].args.includes('--project'));
  assert.equal(sorgular[0].cwd, ayar.kasa);
});

test('avenox kurulu değilse Kovan kendi düz aramasına döner, Python çağrılmaz', async (t) => {
  const ayar = await kasaKur(t, { v3: false });
  const { calistirici, cagrilar } = sahte({});
  const baglam = await baglamOku(ayar, 'Deneme', { sorgu: 'kovan paneli tailscale', calistirici });
  assert.match(baglam, /İlgili not: notlar\/panel\.md/);
  assert.equal(cagrilar.length, 0);
  assert.equal(await avenoxV3(ayar, { calistirici }), null);
});

test('birleşen iş için makbuz proje sayfasını kaynak gösterir, sır ve geçersiz bağlantı gitmez', async (t) => {
  const ayar = await kasaKur(t);
  const { calistirici, cagrilar } = sahte({ receipt: () => ({ status: 'succeeded' }) });
  const sonuc = await avenoxMakbuz(ayar, {
    olay: 'kovan-is-1', projeAd: 'Deneme', harness: 'claude', link: 'javascript:alert(1)',
    ozet: 'Deneme: iş birleşti, anahtar sk-ant-abcdefghijklmnopqrstuvwxyz0123',
  }, { calistirici });
  assert.equal(sonuc.status, 'succeeded');
  const { args } = cagrilar.find(({ args: a }) => a.includes('receipt'));
  assert.deepEqual(args.slice(args.indexOf('receipt'), args.indexOf('receipt') + 5), ['receipt', '--harness', 'claude', '--event-id', 'kovan-is-1']);
  assert.equal(args[args.indexOf('--ref') + 1], 'Kovan/Projeler/Deneme.md');
  assert.ok(!args.includes('--link'));
  assert.doesNotMatch(args[args.indexOf('--summary') + 1], /sk-ant-abcdefghij/);
});
