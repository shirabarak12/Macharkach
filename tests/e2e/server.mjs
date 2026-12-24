// Starts the real server on an empty test database (never the one with your data).
import { register } from 'node:module';
import pg from 'pg';

register('tsx/esm', import.meta.url, { data: true });
const url = new URL(process.env.DATABASE_URL);
const name = url.pathname.slice(1);
if (!name.endsWith('_e2e')) throw new Error(`refusing to reset database "${name}"`);
url.pathname = '/postgres';
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
await admin.query(`drop database if exists ${name} with (force)`);
await admin.query(`create database ${name}`);
await admin.end();
await import('../../server/index.ts');
