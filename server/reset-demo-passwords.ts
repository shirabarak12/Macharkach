import { createPool } from './db';
import { resetDemoPasswords } from './seed';

const pool = createPool(process.env.DATABASE_URL ?? '');
await resetDemoPasswords(pool);
await pool.end();
console.log('New passwords were written to local/demo-accounts.txt');
