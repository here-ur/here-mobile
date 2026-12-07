import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { digestStringAsync, CryptoDigestAlgorithm, getRandomBytesAsync } from 'expo-crypto';
import { VoiceSqlStore } from '../core/sql-store';
import { nativeHost } from './host';

const stores = new Map<string, Promise<VoiceSqlStore>>();
export function openVoiceStore(scope: string): Promise<VoiceSqlStore> {
  const existing = stores.get(scope); if (existing) return existing;
  const opening = (async () => {
    const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope);
    const keyName = `here.voice-db.${hash}`;
    let key = await SecureStore.getItemAsync(keyName);
    if (!key) {
      key = [...await getRandomBytesAsync(32)].map(b => b.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(keyName, key, {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('암호화 키를 확인하지 못했어요.');
    const db = await SQLite.openDatabaseAsync(`voice-${hash}.db`);
    try {
      await db.execAsync(`PRAGMA key = "x'${key}'";`);
      const cipher = await db.getFirstAsync<Record<string, unknown>>('PRAGMA cipher_version');
      if (!cipher || !Object.values(cipher).some(Boolean)) throw new Error('암호화 저장소가 준비되지 않았어요. 앱을 다시 빌드해 주세요.');
      await nativeHost.protectDatabase(db.databasePath);
      const store = new VoiceSqlStore(db); await store.initialize();
      // Old iOS prototype records are removed only after the shared DB durably accepts them.
      const legacy = await nativeHost.readLegacy(scope);
      for (const batch of legacy.batches) await store.append(batch);
      if (legacy.pending) await store.setPending(legacy.pending);
      await nativeHost.finishLegacy(scope, legacy.pending?.id ?? '');
      return store;
    } catch (error) { await db.closeAsync(); throw error; }
  })().catch(error => { stores.delete(scope); throw error; });
  stores.set(scope, opening); return opening;
}
