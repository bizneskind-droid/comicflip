import { Capacitor } from '@capacitor/core';
import type { ChatGptOAuthPlugin } from '../core/types';

export interface SecretStore {
  get(ref: string): Promise<string | null>;
  set(ref: string, value: string): Promise<void>;
  delete(ref: string): Promise<void>;
  has(ref: string): Promise<boolean>;
}

export interface SecretStoreOptions {
  oauthPlugin?: () => ChatGptOAuthPlugin | null;
  storage?: Storage;
}

const SECRET_PREFIX = 'cv2-secret:';
const WEB_WRAP_KEY_STORAGE = 'cv2-secret-wrap-v1';
const AAD = new TextEncoder().encode('comicflip-secret-v2');
const ENC = new TextEncoder();
const DEC = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function getStorage(explicit?: Storage): Storage | null {
  if (explicit) return explicit;
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function createSecretStore(options: SecretStoreOptions = {}): SecretStore {
  let cachedKey: CryptoKey | null = null;
  const memoryFallback = new Map<string, string>();

  async function resolveKey(): Promise<CryptoKey> {
    if (cachedKey) return cachedKey;

    let rawKeyB64: string | null = null;
    const plugin = options.oauthPlugin?.();
    if (plugin && Capacitor.isNativePlatform()) {
      const wrapped = await plugin.getOrCreateWrappingKey();
      rawKeyB64 = wrapped.keyBase64Url;
    } else {
      // ponytail: WebCrypto AES-GCM key persisted in localStorage protects against
      // casual plaintext leaks; true hardware-backed storage requires native KeyStore.
      const store = getStorage(options.storage);
      rawKeyB64 = store?.getItem(WEB_WRAP_KEY_STORAGE) ?? null;
      if (!rawKeyB64) {
        const raw = crypto.getRandomValues(new Uint8Array(32));
        rawKeyB64 = toBase64Url(raw);
        store?.setItem(WEB_WRAP_KEY_STORAGE, rawKeyB64);
      }
    }

    cachedKey = await crypto.subtle.importKey(
      'raw',
      fromBase64Url(rawKeyB64),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );
    return cachedKey;
  }

  return {
    async get(ref: string): Promise<string | null> {
      const store = getStorage(options.storage);
      const sealed = store?.getItem(SECRET_PREFIX + ref) ?? memoryFallback.get(ref) ?? null;
      if (!sealed) return null;

      const dot = sealed.indexOf('.');
      if (dot <= 0) return null;

      try {
        const iv = fromBase64Url(sealed.slice(0, dot));
        const cipher = fromBase64Url(sealed.slice(dot + 1));
        const key = await resolveKey();
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: AAD },
          key,
          cipher,
        );
        return DEC.decode(plain);
      } catch {
        return null;
      }
    },

    async set(ref: string, value: string): Promise<void> {
      const trimmed = value.trim();
      if (!trimmed) {
        await this.delete(ref);
        return;
      }

      const key = await resolveKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData: AAD },
          key,
          ENC.encode(trimmed),
        ),
      );
      const sealed = `${toBase64Url(iv)}.${toBase64Url(cipher)}`;
      const store = getStorage(options.storage);
      if (store) {
        store.setItem(SECRET_PREFIX + ref, sealed);
      } else {
        memoryFallback.set(ref, sealed);
      }
    },

    async delete(ref: string): Promise<void> {
      const store = getStorage(options.storage);
      store?.removeItem(SECRET_PREFIX + ref);
      memoryFallback.delete(ref);
    },

    async has(ref: string): Promise<boolean> {
      const store = getStorage(options.storage);
      return (store?.getItem(SECRET_PREFIX + ref) ?? memoryFallback.get(ref) ?? null) !== null;
    },
  };
}
