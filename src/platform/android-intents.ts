import { App } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';

/** Return `true` to consume the back press and stop propagation down the stack. */
export type BackButtonHandler = () => boolean | void;
export type FileIntentHandler = (uri: string) => void;

const SUPPORTED_EXT_RE = /\.(cbz|cbr|pdf)(?:[?#]|$)/i;

const backStack: BackButtonHandler[] = [];
const fileListeners = new Set<FileIntentHandler>();
let pendingFileUris: string[] = [];
let activeCleanup: (() => void) | null = null;

export function pushBackHandler(handler: BackButtonHandler): () => void {
  backStack.push(handler);
  return () => {
    const idx = backStack.lastIndexOf(handler);
    if (idx !== -1) backStack.splice(idx, 1);
  };
}

export function isComicIntentUri(uri: string): boolean {
  if (!uri) return false;
  if (uri.startsWith('content://')) return true;
  if (uri.startsWith('file://')) return SUPPORTED_EXT_RE.test(uri);
  return false;
}

export function onFileIntent(handler: FileIntentHandler): () => void {
  fileListeners.add(handler);
  if (pendingFileUris.length > 0) {
    const queued = pendingFileUris;
    pendingFileUris = [];
    for (const uri of queued) handler(uri);
  }
  return () => {
    fileListeners.delete(handler);
  };
}

function dispatchFileIntent(uri: string): void {
  if (!isComicIntentUri(uri)) return;
  if (fileListeners.size === 0) {
    pendingFileUris.push(uri);
    return;
  }
  for (const listener of fileListeners) listener(uri);
}

/**
 * Reads a `content://` or `file://` intent URI into a Blob via Capacitor's
 * native bridge URL so large archives avoid base64 inflation in JS memory.
 */
export async function readIntentFile(uri: string, signal?: AbortSignal): Promise<Blob> {
  if (!isComicIntentUri(uri)) {
    throw new Error(`Unsupported intent URI: ${uri}`);
  }
  const src = Capacitor.convertFileSrc(uri);
  const res = await fetch(src, { signal });
  if (!res.ok) {
    throw new Error(`Failed to read intent file (${res.status})`);
  }
  return res.blob();
}

/**
 * Wires `@capacitor/app` `backButton` and `appUrlOpen` listeners plus cold-start
 * launch URL handling. No-op on web. Safe to call multiple times.
 */
export function initAndroidIntents(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  if (activeCleanup) return activeCleanup;

  let disposed = false;
  const handles: PluginListenerHandle[] = [];

  const attach = async (): Promise<void> => {
    const backHandle = await App.addListener('backButton', ({ canGoBack }) => {
      for (let i = backStack.length - 1; i >= 0; i--) {
        const handler = backStack[i];
        if (handler && handler() === true) return;
      }
      if (canGoBack) {
        window.history.back();
      } else {
        void App.exitApp();
      }
    });

    const urlHandle = await App.addListener('appUrlOpen', ({ url }) => {
      dispatchFileIntent(url);
    });

    if (disposed) {
      void backHandle.remove();
      void urlHandle.remove();
      return;
    }

    handles.push(backHandle, urlHandle);

    const launch = await App.getLaunchUrl();
    if (!disposed && launch?.url) {
      dispatchFileIntent(launch.url);
    }
  };

  void attach();

  activeCleanup = () => {
    disposed = true;
    activeCleanup = null;
    for (const h of handles) {
      void h.remove();
    }
    handles.length = 0;
  };

  return activeCleanup;
}
