import type pg from 'pg';
import type { SyncTransport, Change, PushResult, RemoteRow } from '../../shared/sync';

/**
 * Test transport: calls the SAME SQL (sync_push, sync_records under RLS, sync_counts) that the Supabase client calls
 * through PostgREST, using a connection authenticated as one user. Only the HTTP layer and Realtime are not exercised.
 */
export class PgTransport implements SyncTransport {
  online = true;
  failAfter: number | null = null; // simulate an interrupted upload after N changes
  constructor(private c: pg.Client, private uid: string | null) {}
  private check() {
    if (!this.online) throw new Error('Failed to fetch (network offline)');
  }
  async userId() {
    this.check();
    return this.uid;
  }
  async push(changes: Change[]): Promise<PushResult[]> {
    this.check();
    let batch = changes;
    if (this.failAfter !== null) {
      batch = changes.slice(0, this.failAfter);
      await this.c.query('select public.sync_push($1::jsonb)', [JSON.stringify(batch)]);
      this.failAfter = null;
      throw new Error('Failed to fetch (connection dropped)');
    }
    const r = await this.c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(batch)]);
    return r.rows[0].r;
  }
  async pull(since: number, limit: number): Promise<RemoteRow[]> {
    this.check();
    const r = await this.c.query('select tbl,id,data,deleted,rev::int as rev,client_updated_at,device_id,schema_version from sync_records where rev > $1 order by rev limit $2', [since, limit]);
    return r.rows.map((x) => ({ ...x, client_updated_at: x.client_updated_at ? new Date(x.client_updated_at).toISOString() : null }));
  }
  async counts() {
    this.check();
    return (await this.c.query('select public.sync_counts() c')).rows[0].c;
  }
}
