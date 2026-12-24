import { statfs } from 'node:fs/promises';
import { freemem, homedir, tmpdir } from 'node:os';
import { calistir } from './ortak.mjs';

const GB = 1024 ** 3;

async function bosDisk(yol) {
  const { bavail, bsize } = await statfs(yol);
  return (bavail * bsize) / GB;
}

// Windows'ta programları durduran sınır fiziksel bellek değil, sayfa dosyasını da sayan sanal bellektir.
async function bosBellek() {
  if (process.platform !== 'win32') return freemem() / GB;
  const sonuc = await calistir('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory'], { sureMs: 60_000 });
  const kb = Number(sonuc.cikti.trim());
  if (sonuc.kod !== 0 || !kb) throw new Error('Boş bellek ölçülemedi');
  return kb / 1024 ** 2;
}

// Disk ya da bellek dolunca ajanların kayıtları bozulabilir. Yer yoksa iş hiç başlamaz, nedeni sabah mesajına yazılır.
export async function yerVarMi(ayar, proje, { disk = bosDisk, bellek = bosBellek } = {}) {
  const { enAzDiskGB = 10, enAzBellekGB = 4 } = ayar.isci;
  for (const yol of new Set([homedir(), tmpdir(), ayar.durum, proje.yol])) {
    const bos = await disk(yol);
    if (bos < enAzDiskGB) return `Diskte yer az: ${yol} için ${bos.toFixed(1)} GB boş, ${enAzDiskGB} GB gerekiyor.`;
  }
  const bos = await bellek();
  return bos < enAzBellekGB ? `Bellek az: ${bos.toFixed(1)} GB boş, ${enAzBellekGB} GB gerekiyor.` : null;
}
