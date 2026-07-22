import pg from 'pg';
import { config } from '../config.js';

// Parse DATE (OID 1082) as a plain 'YYYY-MM-DD' string instead of a JS Date.
// Default parsing builds a Date at LOCAL midnight; toISOString() then shifts it
// to UTC and can roll back a day (e.g. TZ +7 -> previous date). Keep it literal.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

export const query = (text, params) => pool.query(text, params);
