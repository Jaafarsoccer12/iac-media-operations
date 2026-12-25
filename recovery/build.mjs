import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const output = '.recovery/merged-public';
await mkdir(output, { recursive: true });
await cp('.recovery/legacy-public', output, { recursive: true });
await mkdir(`${output}/iac-mixer`, { recursive: true });
await build({
  entryPoints: ['recovery/mixer-entry.tsx'],
  outfile: `${output}/iac-mixer/mixer.js`,
  bundle: true,
  minify: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  target: ['es2022'],
  logLevel: 'info',
});
await cp('recovery/launcher.js', `${output}/iac-mixer/launcher.js`);
await mkdir(`${output}/iac-atem`, { recursive: true });
await build({
  entryPoints: ['recovery/atem-entry.tsx'], outfile: `${output}/iac-atem/atem.js`,
  bundle: true, minify: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, target: ['es2022'], logLevel: 'info',
});
await cp('recovery/atem-launcher.js', `${output}/iac-atem/launcher.js`);
await writeFile(`${output}/iac-mixer/shell.txt`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Audio Mixer | IAC Media Operations</title><link rel="icon" href="/icons/icon-192.png"><link rel="stylesheet" href="/iac-mixer/mixer.css"><style>*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#1d2938;font:14px system-ui,sans-serif}.recovery-mixer-page{max-width:1600px;margin:auto;padding:16px}.recovery-mixer-page header{display:flex;align-items:center;gap:18px}.recovery-mixer-page h1{font-size:23px}.recovery-mixer-page a{color:#315e9b}@media(max-width:680px){.recovery-mixer-page{padding:8px}.recovery-mixer-page header{flex-wrap:wrap;gap:6px}}</style></head><body><div id="mixer-root"></div><script src="/iac-mixer/mixer.js" defer></script></body></html>`);
const page = await readFile(`${output}/index.html`, 'utf8');
if (!page.includes('login-boot')) throw new Error('The recovered login page is missing.');
console.log('Recovered assets and mixer bundle prepared.');
