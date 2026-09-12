import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assetsDirectory = fileURLToPath(new URL('../assets/', import.meta.url));

const variants = [
  {
    name: 'icon.png',
    size: 1024,
    background: '#ffffff',
    mark: '#1b1a18',
    dot: '#b6684e',
  },
  {
    name: 'icon-dark.png',
    size: 1024,
    background: '#111110',
    mark: '#f8f8f5',
    dot: '#d9896b',
  },
  {
    name: 'icon-tinted.png',
    size: 1024,
    background: '#ffffff',
    mark: '#171717',
    dot: '#171717',
  },
  {
    name: 'splash-icon.png',
    size: 1024,
    mark: '#1b1a18',
    dot: '#b6684e',
  },
  {
    name: 'splash-icon-dark.png',
    size: 1024,
    mark: '#f8f8f5',
    dot: '#d9896b',
  },
  {
    name: 'android-icon-foreground.png',
    size: 512,
    mark: '#1b1a18',
    dot: '#b6684e',
    androidSafeZone: true,
  },
  {
    name: 'android-icon-background.png',
    size: 512,
    background: '#ffffff',
  },
  {
    name: 'android-icon-monochrome.png',
    size: 432,
    mark: '#171717',
    dot: '#171717',
    androidSafeZone: true,
  },
  {
    name: 'favicon.png',
    size: 48,
    background: '#ffffff',
    mark: '#1b1a18',
    dot: '#b6684e',
  },
];

function iconSvg({ size, background, mark, dot, androidSafeZone }) {
  const artwork = mark
    ? `<g${androidSafeZone ? ' transform="translate(10 10) scale(.9)"' : ''}>
  <path d="M63 39v91c0 19 12 31 31 31h61" fill="none" stroke="${mark}" stroke-width="29" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="148" cy="50" r="9" fill="${dot}"/>
</g>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 200 200">
${background ? `<rect width="200" height="200" fill="${background}"/>` : ''}
${artwork}
</svg>`;
}

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'later-brand-'));

try {
  for (const variant of variants) {
    const source = join(temporaryDirectory, `${variant.name}.svg`);
    const output = join(assetsDirectory, variant.name);
    await writeFile(source, iconSvg(variant));
    execFileSync('sips', ['-s', 'format', 'png', source, '--out', output], {
      stdio: 'ignore',
    });
    console.log(`${variant.name} (${variant.size}×${variant.size})`);
  }
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
