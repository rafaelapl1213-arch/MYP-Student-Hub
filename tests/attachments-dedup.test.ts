import { describe, it, expect } from 'vitest';
import { loadSql } from '../electron/db';
import { AppDatabase } from '../shared/db-core';
import { SyncEngine, cloudFilePath, sha256Hex } from '../shared/sync';

describe('attachment upload: identical files are stored once', () => {
  it('uploads by content hash, records the path for other devices, and never re-uploads', async () => {
    const db = await AppDatabase.fromBytes(await loadSql(), null, { save: () => {} });
    const files: Record<string, Uint8Array> = { 'a-report.pdf': new Uint8Array([1, 2, 3]), 'b-report-copy.pdf': new Uint8Array([1, 2, 3]), 'c-other.pdf': new Uint8Array([9]) };
    for (const n of Object.keys(files)) db.create('resources', { title: n, kind: 'file', stored_name: n, original_name: n, mime: 'application/pdf' } as any);
    const uploads: string[] = [];
    const t: any = { uploadFile: async (p: string) => void uploads.push(p) };
    const eng = new SyncEngine(db, t, 'mac');
    const r1 = await eng.uploadFiles('U', async (n) => files[n] ?? null);
    expect(r1.failed).toEqual([]);
    const h = await sha256Hex(files['a-report.pdf']);
    expect(uploads.sort()).toEqual([`U/resources/sha256-${h}`, `U/resources/sha256-${await sha256Hex(files['c-other.pdf'])}`].sort());
    const rows = db.list('resources') as any[];
    expect(rows.filter((x) => x.cloud_path === `resources/sha256-${h}`)).toHaveLength(2);
    expect(cloudFilePath('U', rows.find((x) => x.stored_name === 'b-report-copy.pdf'))).toBe(`U/resources/sha256-${h}`);
    await eng.uploadFiles('U', async (n) => files[n] ?? null);
    expect(uploads).toHaveLength(2);
    // Files uploaded by 2.0.0 (no cloud_path) are still found by their stored name.
    expect(cloudFilePath('U', { stored_name: 'old.pdf', cloud_path: '' })).toBe('U/resources/old.pdf');
    // Local originals are untouched (no compression or re-encoding of documents).
    expect(Array.from(files['a-report.pdf'])).toEqual([1, 2, 3]);
  });
});
