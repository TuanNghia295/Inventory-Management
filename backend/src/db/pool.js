import pg from 'pg';
import { config } from '../config.js';

// Parse DATE (OID 1082) as a plain 'YYYY-MM-DD' string instead of a JS Date.
// Default parsing builds a Date at LOCAL midnight; toISOString() then shifts it
// to UTC and can roll back a day (e.g. TZ +7 -> previous date). Keep it literal.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

// Idle clients can fail (server restart, network drop). Without a listener the
// 'error' event is thrown as an uncaught exception and kills the process.
pool.on('error', (err) => console.error('[pg] idle client error:', err));

export const query = (text, params) => pool.query(text, params);

// Runs `fn` inside a single transaction, passing it a `query`-shaped function
// bound to the transaction's client. Any rejection rolls the whole unit back,
// so a mid-way failure cannot leave half-written activities behind.
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn((text, params) => client.query(text, params));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('[pg] rollback failed:', rollbackErr);
    }
    throw err;
  } finally {
    client.release();
  }
}
