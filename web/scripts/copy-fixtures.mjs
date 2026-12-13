// Copies the fixtures (a snapshot of the pipeline's export) into public/data/ when that folder is empty.
// The pipeline (`make web-data`) owns public/data/; its exports are never overwritten.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'public', 'data');
const files = ['scenario.json', 'validation.json', 'queries.json', 'store.trig', 'mappings.json'];

mkdirSync(target, { recursive: true });
const present = readdirSync(target).filter((f) => !f.startsWith('.'));
if (present.length > 0) {
  console.log(`public/data/ already holds ${present.join(', ')}; fixtures not copied`);
} else {
  for (const f of files) copyFileSync(join(root, 'fixtures', f), join(target, f));
  console.log(`copied ${files.join(', ')} from fixtures/ into public/data/`);
}
