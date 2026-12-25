import { createDecipheriv } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The historical server bundle is encrypted because this repository is public.
// Cloudflare Builds supplies IAC_RECOVERY_KEY as a build secret.
if (process.env.IAC_RECOVERY_KEY) {
  const key = Buffer.from(process.env.IAC_RECOVERY_KEY, 'base64');
  const input = readFileSync('recovery/legacy.enc');
  if (key.length !== 32 || input.subarray(0, 4).toString() !== 'IAC1') throw Error('Invalid recovery archive or build secret');
  const decoder = createDecipheriv('aes-256-gcm', key, input.subarray(4, 16));
  decoder.setAuthTag(input.subarray(16, 32));
  const plain = Buffer.concat([decoder.update(input.subarray(32)), decoder.final()]);
  const dir = mkdtempSync(join(tmpdir(), 'iac-recovery-'));
  try {
    mkdirSync('.recovery', { recursive: true });
    const archive = join(dir, 'legacy.tar.gz');
    writeFileSync(archive, plain, { mode: 0o600 });
    const result = spawnSync('tar', ['-xzf', archive, '-C', '.recovery'], { stdio: 'inherit' });
    if (result.error || result.status !== 0) throw Error('Could not unpack the recovered site');
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else if (!existsSync('.recovery/legacy-worker.mjs') || !existsSync('.recovery/legacy-public/index.html')) {
  throw Error('IAC_RECOVERY_KEY is required to build the restored site');
}
