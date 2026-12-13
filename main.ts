// Lumen Deep — hand-in program for the make.fun maze bounty.
//
// Copies the playable game (game/) and its screenshots (screenshots/) into
// the output directory and writes dossier.json there with the kit's
// vendored buildDossier, so the judge reads exactly what ships.
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const part of ['game', 'screenshots']) {
  const src = join(here, part);
  if (!existsSync(src)) {
    console.error(`main.ts: ${part}/ is missing next to main.ts`);
    process.exit(1);
  }
  mkdirSync(join(out, part), { recursive: true });
  cpSync(src, join(out, part), { recursive: true });
}

try {
  // Dossier caps from the bounty rules: at most 4 screenshots of 256 KiB,
  // game/ at most 993 entries and 48 MiB, paths at most 1000 bytes,
  // dossier text 160 KiB.
  const caps = {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  };
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('game/, screenshots/ and dossier.json written to', out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
