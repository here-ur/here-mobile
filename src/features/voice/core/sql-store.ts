import type { Batch, PendingCall, VoiceStore } from './types.ts';

export interface SqlDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: (string | number | null)[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T | null>;
}
const canonical = (batch: Batch) => JSON.stringify({id: batch.id, messages: batch.messages.map(m => ({id: m.id, role: m.role, content: m.content, at: m.at}))});

/** Storage policy is shared. Production supplies SQLCipher, tests supply an isolated SQLite file. */
export class VoiceSqlStore implements VoiceStore {
  private db: SqlDatabase; private tail: Promise<unknown> = Promise.resolve();
  constructor(db: SqlDatabase) { this.db = db; }
  async initialize() {
    await this.db.execAsync('CREATE TABLE IF NOT EXISTS voice_batches (id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at REAL NOT NULL); CREATE TABLE IF NOT EXISTS voice_pending (slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL, uncertain INTEGER NOT NULL);');
    await this.db.runAsync('DELETE FROM voice_batches WHERE created_at <= ?', Date.now()-30*86400_000);
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work); this.tail = result.catch(() => {}); return result;
  }
  pending() { return this.serialize(async () => {
    const row = await this.db.getFirstAsync<{id: string; uncertain: number}>('SELECT id, uncertain FROM voice_pending WHERE slot = 1');
    return row ? {id: row.id, uncertain: !!row.uncertain} : null;
  }); }
  setPending(call: PendingCall) { return this.serialize(async () => {
    await this.db.runAsync('INSERT INTO voice_pending(slot, id, uncertain) VALUES (1, ?, ?) ON CONFLICT(slot) DO UPDATE SET uncertain = excluded.uncertain WHERE voice_pending.id = excluded.id', call.id, Number(call.uncertain));
    const row = await this.db.getFirstAsync<{id: string}>('SELECT id FROM voice_pending WHERE slot = 1');
    if (row?.id !== call.id) throw new Error('이전 통화 기록이 남아 있어요.');
  }); }
  clearPending(id: string) { return this.serialize(async () => { await this.db.runAsync('DELETE FROM voice_pending WHERE slot = 1 AND id = ?', id); }); }
  append(batch: Batch) { return this.serialize(async () => {
    if (!batch.id || !batch.messages.length || batch.messages.some(m => !['user','assistant'].includes(m.role) || !m.id || !m.content || !Number.isFinite(m.at))) throw new Error('저장할 발언을 확인하지 못했어요.');
    const payload = canonical(batch), oldest = Math.min(...batch.messages.map(m => m.at));
    await this.db.runAsync('INSERT OR IGNORE INTO voice_batches(id, payload, created_at) VALUES (?, ?, ?)', batch.id, payload, oldest);
    const row = await this.db.getFirstAsync<{payload: string}>('SELECT payload FROM voice_batches WHERE id = ?', batch.id);
    if (row?.payload !== payload) throw new Error('같은 기록 ID에 다른 내용이 있어요.');
  }); }
  first() { return this.serialize(async () => {
    await this.db.runAsync('DELETE FROM voice_batches WHERE created_at <= ?', Date.now()-30*86400_000);
    const row = await this.db.getFirstAsync<{payload: string}>('SELECT payload FROM voice_batches ORDER BY rowid LIMIT 1');
    return row ? JSON.parse(row.payload) as Batch : null;
  }); }
  acknowledge(id: string) { return this.serialize(async () => { await this.db.runAsync('DELETE FROM voice_batches WHERE id = ?', id); }); }
}
