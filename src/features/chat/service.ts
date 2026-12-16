import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { digestStringAsync, CryptoDigestAlgorithm, getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { auth } from '../../services/auth';
import { appConfig } from '../../config';
import { nativeHost } from '../voice/adapters/host';
import { ChatClient, ChatRequestError, type ChatDocument } from './client';

export function createChat(user: string) {
  let opening: Promise<SQLite.SQLiteDatabase> | undefined;
  const database = () => opening ??= (async () => {
    const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, `${appConfig.apiBaseUrl}/${user}`);
    const keyName = `here.chat-db.${hash}`;
    let key = await SecureStore.getItemAsync(keyName);
    if (!key) {
      key = [...await getRandomBytesAsync(32)].map(b => b.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(keyName, key, {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('암호화 키 오류');
    const db = await SQLite.openDatabaseAsync(`chat-${hash}.db`);
    try {
      await db.execAsync(`PRAGMA key = "x'${key}'";`);
      const cipher = await db.getFirstAsync<Record<string, unknown>>('PRAGMA cipher_version');
      if (!cipher || !Object.values(cipher).some(Boolean)) throw new Error('암호화 저장소 오류');
      await nativeHost.protectDatabase(db.databasePath);
      await db.execAsync('CREATE TABLE IF NOT EXISTS chat_document (slot INTEGER PRIMARY KEY CHECK(slot=1), payload TEXT NOT NULL)');
      return db;
    } catch (e) { await db.closeAsync(); throw e; }
  })().catch(e => { opening = undefined; throw e; });
  return new ChatClient({uuid: randomUUID, store: {
    async load() {
      const row = await (await database()).getFirstAsync<{payload: string}>('SELECT payload FROM chat_document WHERE slot=1');
      if (!row) return null;
      const value = JSON.parse(row.payload) as ChatDocument;
      const cutoff = Date.now()-30*86400_000;
      return {queued: (value.queued ?? []).filter(m => m.at > cutoff), messages: value.messages.filter(m => m.at > cutoff), outbox: value.outbox.filter(b => b.messages.every(m => m.at > cutoff)), pending: value.pending && value.pending.userAt > cutoff ? value.pending : null};
    },
    async save(value) { await (await database()).runAsync('INSERT OR REPLACE INTO chat_document(slot,payload) VALUES(1,?)', JSON.stringify(value)); },
  }, async request(path, body, signal) {
    if (!auth) throw new Error('로그인이 필요해요.');
    let {data, error} = await auth.auth.getSession();
    if (error || data.session?.user.id !== user) throw new Error('로그인을 다시 확인해 주세요.');
    if ((data.session.expires_at ?? 0) < Date.now()/1000+180) {
      const renewed = await auth.auth.refreshSession(); data = renewed.data; error = renewed.error;
    }
    if (error || data.session?.user.id !== user || signal.aborted) throw new Error('로그인을 다시 확인해 주세요.');
    const abort = new AbortController();
    const cancel = () => abort.abort(); signal.addEventListener('abort', cancel, {once: true});
    const timer = setTimeout(cancel, path === '/api/chat' ? 125000 : 15000);
    try {
      const response = await fetch(`${appConfig.apiBaseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}`, 'X-Here-History': 'v2'},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: abort.signal,
      });
      const raw = await response.text();
      if (raw.length > 1_000_000) throw new Error('답변 크기를 확인해 주세요.');
      const result = JSON.parse(raw);
      if (!response.ok) throw new ChatRequestError(typeof result.error === 'string' ? result.error.slice(0,300) : '대화 연결을 확인해 주세요.', response.status);
      return result;
    } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
  }});
}
