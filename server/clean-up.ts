import type { Db } from './db';

export async function cleanUp(pool: Db): Promise<void> {
  try {
    await pool.query('select private.purge_deleted_tasks()');
    await pool.query(`delete from public.shared_tasks where deleted_at < now() - interval '30 days'`);
    await pool.query(`delete from public.updates where created_at < now() - interval '30 days'`);
    await pool.query(`delete from public.reminders where shown_at < now() - interval '30 days'`);
    await pool.query(`delete from public.weekly_summaries where week_start < current_date - 90`);
    await pool.query(`delete from public.notes where deleted_at < now() - interval '30 days'`);
    await pool.query(`delete from public.ai_proposals where target_day < current_date - 2`);
    await pool.query('delete from private.sessions where expires_at < now()');
    await pool.query('delete from private.idempotency where expires_at < now()');
    await pool.query('delete from private.attempts where reset_at < now()');
  } catch (err) {
    console.error('Daily clean-up failed:', err instanceof Error ? err.message : err);
  }
}
