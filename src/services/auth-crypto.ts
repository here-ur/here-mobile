import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto';

// Supabase PKCE needs secure random bytes and SHA-256 on Hermes. Never fall back
// to Math.random or a plain challenge. Preserve a complete WebCrypto if present.
if (!globalThis.crypto?.subtle) {
  const current = globalThis.crypto ?? {};
  Object.defineProperty(globalThis, 'crypto', {configurable: true, value: {
    ...current,
    getRandomValues,
    subtle: {digest: (algorithm: string | {name: string}, data: BufferSource) => {
      if ((typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase() !== 'SHA-256') throw new Error('Unsupported digest');
      return digest(CryptoDigestAlgorithm.SHA256, data);
    }},
  }});
}
