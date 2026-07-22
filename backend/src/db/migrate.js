// Runs schema.sql + seed.sql against Postgres. Idempotent.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const dir = path.dirname(fileURLToPath(import.meta.url));

async function run() {
  const schema = fs.readFileSync(path.join(dir, 'schema.sql'), 'utf8');
  const seed = fs.readFileSync(path.join(dir, 'seed.sql'), 'utf8');
  await pool.query(schema);
  await pool.query(seed);
  console.log('✓ migrate + seed done');
  await pool.end();
}

run().catch((e) => {
  const cause = e.errors?.[0]?.message || e.message || String(e);
  console.error('migrate failed:', cause);
  if (e.code === 'ECONNREFUSED') {
    console.error(
      '\n→ Postgres is not reachable. Start it first from the repo root:\n' +
        '    docker compose up -d postgres\n'
    );
  }
  process.exit(1);
});
