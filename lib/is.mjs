import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { calistir, git, oku, ozet, sirGizle, yaz } from './ortak.mjs';

const slug = (yazi) => yazi.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, (harf) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[harf])
  .normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

export async function calismaKlasoru(depo, runId) {
  const liste = await git(depo, 'worktree', 'list', '--porcelain');
  return liste.split('\n').filter((satir) => satir.startsWith('worktree ')).map((satir) => satir.slice(9))
    .find((yol) => yol.split(/[\\/]/).includes(runId));
}

async function bagliKlasorler(proje) {
  return JSON.parse((await oku(join(proje.yol, 'zs-kit.json'), '{}')).replace(/^\uFEFF/, '')).linkDirs ?? [];
}

// Çalışma kopyası bu klasörlere bağlantıyla ulaşır: işçinin oradaki değişikliği git'te görünmez, canlı projeyi bozar.
async function klasorIzi(kok) {
  const satirlar = [];
  const gez = async (klasor) => {
    const girdiler = await readdir(klasor, { withFileTypes: true }).catch((hata) => {
      if (hata.code === 'ENOENT') return [];
      throw hata;
    });
    for (const girdi of girdiler) {
      if (girdi.name === '__pycache__') continue;
      const yol = join(klasor, girdi.name);
      const bilgi = await lstat(yol);
      if (bilgi.isDirectory()) await gez(yol);
      else satirlar.push(`${yol}|${bilgi.size}|${bilgi.mtimeMs}`);
    }
  };
  await gez(kok);
  return ozet(satirlar.sort().join('\n'));
}

// zs-run yazar, test eder ve başka firmanın modeline inceletir. Burada yalnız sonucu ayrı bir dala
// kaydederiz: ana dala birleştirme ve uzak depoya gönderme yoktur.
export async function isYap(ayar, proje, is, dersler, { tarih, kos = calistir } = {}) {
  const klasor = join(ayar.durum, 'isler', `${tarih}-${slug(is.baslik)}-${ozet(is.tarif).slice(0, 4)}`);
  const kurallar = dersler.filter(({ id }) => is.dersler.includes(id)).map(({ yazi }) => `- ${yazi}`).join('\n');
  const girdi = join(klasor, 'girdi.json');
  await yaz(girdi, JSON.stringify({
    task: `${is.tarif}\n\nKabul ölçütü: ${is.kabul}\n\nKurallar (yalnız nasıl çalışacağını anlatır, tarife yeni şart eklemez):\n${kurallar}\n- Var olan testleri silme ya da gevşetme.\n- Commit, push ve yayınlama yapma.`.replace('eklemez):\n\n', 'eklemez):\n'),
  }, null, 2));
  const bagli = await bagliKlasorler(proje);
  const izAl = () => Promise.all(bagli.map((ad) => klasorIzi(join(proje.yol, ad))));
  const onceki = await izAl();
  const zsRun = ayar.isci.zsRun;
  const kit = join(zsRun, '..', '..');
  const sonuc = await kos(process.execPath, [zsRun, '--cwd', proje.yol, '--input', girdi, '--title', is.baslik, '--risk', is.risk, '--worktree'],
    { cwd: kit, sureMs: ayar.isci.sureDk * 60_000 });
  await yaz(join(klasor, 'isci.log'), `${sonuc.cikti}\n${sonuc.hata}`);
  if (sonuc.kod === 3) return { sonuc: 'ertelendi', neden: 'İşçilerin kotası uygun değildi.', klasor };
  // Kod 5: motor işi bırakmamış olabilir. Çalışma klasörüne dokunmak, yazılmakta olan kodu bozar.
  if (sonuc.kod === 5) return { sonuc: 'belirsiz', neden: 'İşçi sonucu bildirmeden ayrıldı, iş arkada sürüyor olabilir. Çalışma klasörüne dokunmadım.', klasor };
  const sonraki = await izAl();
  const bozulan = bagli.filter((_, sira) => onceki[sira] !== sonraki[sira]);
  const gecti = sonuc.kod === 0 && !bozulan.length;
  const kosular = await kosuKayitlari(sonuc.hata);
  const neden = gecti ? '' : bozulan.length ? `İş sırasında canlı klasör değişti: ${bozulan.join(', ')}. İşçi ya da başka bir program yazmış olabilir.` : sonuc.sureDoldu ? 'Süre doldu.' : asilNeden(kosular) || sonNeden(sonuc.hata);
  try {
    const kayit = await dalaKoy(proje, is, gecti ? kosular.at(-1) : enIleri(kosular), { tarih, gecti });
    if (kayit) return { sonuc: gecti ? 'hazir' : 'yarim', neden, ...kayit, klasor };
    return { sonuc: 'olmadi', neden: neden || 'İşçi bitti dedi ama hiçbir dosya değişmedi.', klasor };
  } catch (hata) {
    return { sonuc: 'olmadi', neden: neden ? `${neden} Kod da dala konamadı: ${hata.message}` : hata.message, klasor };
  }
}

// Onaylanmayan iş de saklanır: test ortamı yüzünden takılan doğru bir düzeltme kaybolmasın.
async function dalaKoy(proje, is, kosu, { tarih, gecti }) {
  const agac = kosu?.runId && await calismaKlasoru(proje.yol, kosu.runId);
  if (!agac) {
    if (gecti) throw new Error('İş bitti denildi ama çalışma klasörü bulunamadı.');
    return null;
  }
  const baglar = await bagliKlasorler(proje);
  // Hem .gitignore'da hem hariç listesinde olan yol git add'i hatayla bitirir; bağlı klasörler sonradan çıkarılır.
  await git(agac, 'add', '-A', '--', '.');
  if (baglar.length) await git(agac, 'reset', '-q', '--', ...baglar);
  const dosyalar = (await git(agac, 'diff', '--cached', '--name-only')).trim();
  const not = gecti ? '' : 'DOĞRULANMADI: testler ya da inceleme geçmedi.\n\n';
  if (dosyalar) await git(agac, 'commit', '--no-verify', '-m', `${is.baslik}\n\n${not}${is.neden}\n\nKovan gece turu, ${tarih}`);
  const taban = (await git(proje.yol, 'rev-parse', 'HEAD')).trim();
  const uc = (await git(agac, 'rev-parse', 'HEAD')).trim();
  const degisen = (await git(agac, 'diff', '--name-only', `${taban}...${uc}`)).trim().split('\n').filter(Boolean);
  if (!degisen.length) return null;
  const dal = `${gecti ? 'kovan' : 'kovan-yarim'}/${tarih}-${slug(is.baslik)}-${ozet(uc).slice(0, 4)}`;
  await git(proje.yol, 'branch', dal, uc);
  return { dal, uc, dosyalar: degisen };
}

const sonNeden = (hata) => hata.trim().split('\n').filter((satir) => satir.trim() && !satir.trim().startsWith('at ')).at(-1)?.trim().slice(0, 200) || 'İşçi neden bildirmedi.';

const denetimler = (kosu) => kosu.terminalResult?.context?.verifiers ?? [];

// Yükseltilen ikinci deneme kotadan yarım kalabilir. Saklanacak kod, en çok denetime ulaşan denemeninkidir.
const enIleri = (kosular) => kosular.reduce((iyi, kosu) => (!iyi || denetimler(kosu).length >= denetimler(iyi).length ? kosu : iyi), null);

// Günlüğün son satırı çoğu zaman yan bir uyarıdır. Asıl neden reddeden denetimde, o yoksa kaydedilen hatadadır.
export function asilNeden(kosular) {
  const sade = (metin) => sirGizle(String(metin)).trim().split(/\r?\n/).filter((satir) => satir.trim()).at(-1)?.trim().slice(0, 200) ?? '';
  for (const kosu of [...kosular].reverse()) {
    for (const { execution, message } of denetimler(kosu)) {
      let sonuc;
      try { sonuc = typeof message === 'string' ? JSON.parse(message) : message; } catch { continue; }
      if (sonuc?.signals?.verdict === 'rejected') return `${execution?.node ?? 'denetim'} geçmedi: ${sade(sonuc.diagnostic?.message ?? '')}`;
    }
  }
  const kayit = kosular.at(-1)?.terminalResult?.context?.recorded?.at(-1)?.message;
  return kayit ? sade(kayit) : '';
}

// zs-run her koşunun klasörünü stderr'e tek başına bir satır olarak, sırayla yazar.
async function kosuKayitlari(hata) {
  const kayitlar = [];
  for (const satir of hata.split(/\r?\n/).map((parca) => parca.trim())) {
    if (!/^(?:[A-Za-z]:|[\\/]).*[\\/]runs[\\/][^\\/]+$/.test(satir)) continue;
    const metin = await oku(join(satir, 'decision.json'));
    if (metin) kayitlar.push(JSON.parse(metin));
  }
  return kayitlar;
}
