import { lstat, mkdir, readdir, realpath, rmdir, stat, symlink, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { git } from './ortak.mjs';

// Çalışma kopyaları (worktree) için güvenli aç/kapat.
//
// Tehlike: Windows'ta bir worktree'nin içindeki junction, canlı projedeki bir klasörü (örneğin .venv,
// node_modules) gösterir. `git worktree remove --force` ya da özyinelemeli silme bu bağlantının
// içine girerse canlı klasör boşalır. Kural: silmeden önce bütün bağlantılar tek tek, hedeflerine
// dokunmadan kaldırılır; bağlantı kalmadığı doğrulanmadan silme yapılmaz.

const icinde = (ebeveyn, yol) => {
  const fark = relative(ebeveyn, yol);
  return fark === '' || (fark !== '..' && !fark.startsWith(`..${sep}`) && !isAbsolute(fark));
};

// Bağlantıların içine girmeden gezer. Junction da Node'da sembolik bağ olarak görünür.
export async function baglantilariBul(kok) {
  const bulunan = [];
  const gez = async (klasor) => {
    const girdiler = await readdir(klasor, { withFileTypes: true }).catch((hata) => {
      if (hata.code === 'ENOENT') return [];
      throw hata;
    });
    for (const girdi of girdiler) {
      if (girdi.name === '.git') continue;
      const yol = join(klasor, girdi.name);
      const bilgi = await lstat(yol);
      if (bilgi.isSymbolicLink()) bulunan.push(yol);
      else if (bilgi.isDirectory()) await gez(yol);
    }
  };
  await gez(kok);
  return bulunan;
}

// Bağlantının kendisini kaldırır, gösterdiği klasöre dokunmaz.
async function baglantiKaldir(yol) {
  try {
    await unlink(yol);
  } catch (hata) {
    // Eski Windows sürümlerinde junction unlink ile değil rmdir ile kalkar; rmdir de içi boş olmayan
    // gerçek klasörü silmez, yani hedef yine korunur.
    if (!['EPERM', 'EISDIR', 'EACCES'].includes(hata.code)) throw hata;
    await rmdir(yol);
  }
  const kalan = await lstat(yol).catch(() => null);
  if (kalan) throw new Error(`Bağlantı kaldırılamadı: ${yol}`);
}

export async function baglantilariSok(kok) {
  const baglar = await baglantilariBul(kok);
  for (const yol of baglar) await baglantiKaldir(yol);
  const kalan = await baglantilariBul(kok);
  if (kalan.length) throw new Error(`Bağlantılar kaldırılamadı, silme yapılmadı: ${kalan.join(', ')}`);
  return baglar.map((yol) => relative(kok, yol));
}

export async function agacAc({ depo, klasor, dal, baglanacak = [] }) {
  await mkdir(dirname(klasor), { recursive: true });
  await git(depo, 'worktree', 'add', '-q', '-b', dal, klasor, 'HEAD');
  const depoGercek = await realpath(depo);
  const agacGercek = await realpath(klasor);
  const baglanan = [];
  for (const ad of baglanacak) {
    if (typeof ad !== 'string' || !ad || isAbsolute(ad) || ad.split(/[\\/]/).includes('..')) throw new Error(`Geçersiz bağlı klasör: ${ad}`);
    const kaynak = resolve(depoGercek, ad);
    const kaynakBilgi = await stat(kaynak).catch(() => null);
    if (!kaynakBilgi?.isDirectory()) continue;
    const hedef = resolve(agacGercek, ad);
    if (!icinde(agacGercek, hedef)) throw new Error(`Bağlı klasör çalışma kopyasının dışına çıkıyor: ${ad}`);
    if (await lstat(hedef).catch(() => null)) continue;
    await mkdir(dirname(hedef), { recursive: true });
    await symlink(kaynak, hedef, 'junction');
    baglanan.push(ad);
  }
  return { klasor: agacGercek, dal, baglanan };
}

// Çalışma kopyasını kapatır. Dal kalır: içindeki commit kaybolmaz.
export async function agacKapat({ depo, klasor }) {
  if (!(await lstat(klasor).catch(() => null))) {
    await git(depo, 'worktree', 'prune').catch(() => {});
    return { kaldirilan: [] };
  }
  const kaldirilan = await baglantilariSok(klasor);
  // Bağlantılar gittiği için --force artık yalnız bu kopyanın kendi dosyalarını siler.
  await git(depo, 'worktree', 'remove', '--force', klasor);
  return { kaldirilan };
}
