import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ChatGptOAuthPlugin } from '../core/types';

export const ChatGptOAuth = registerPlugin<ChatGptOAuthPlugin>('ChatGptOAuth');

export function isChatGptOAuthAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('ChatGptOAuth');
}

export function getChatGptOAuthPlugin(): ChatGptOAuthPlugin | null {
  return isChatGptOAuthAvailable() ? ChatGptOAuth : null;
}
