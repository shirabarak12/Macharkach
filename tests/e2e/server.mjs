// Starts the real server on an empty test database (never the one with your data).
import { register } from 'node:module';
import pg from 'pg';
import { startFakeAi } from './fake-ai.mjs';
import { startFakeGoogle } from './fake-google.mjs';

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
startFakeAi(Number(new URL(process.env.GOOGLE_GEMINI_BASE_URL).port));
startFakeGoogle(Number(new URL(process.env.GOOGLE_TEST_URL).port));
await import('../../server/index.ts');
