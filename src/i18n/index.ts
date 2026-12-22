import type { ErrorCode } from '../core/errors';
import type { LocaleId, ReadingStatus } from '../core/types';
import { en } from './en';
import { ru, type TranslationSchema } from './ru';

type LeafPath<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : LeafPath<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type TranslationKey = LeafPath<TranslationSchema>;
export type TranslationParams = Record<string, string | number>;

export const DEFAULT_LOCALE: LocaleId = 'ru';

export const locales = {
  ru,
  en,
} as const;

function lookup(dict: Record<string, unknown>, path: string): string | undefined {
  let current: unknown = dict;
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null || !(segment in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === 'string' ? current : undefined;
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function t(
  locale: LocaleId,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const dict = locales[locale] ?? locales[DEFAULT_LOCALE];
  const value = lookup(dict, key) ?? lookup(locales.en, key) ?? key;
  return interpolate(value, params);
}

export function errorMessage(
  locale: LocaleId,
  code: ErrorCode,
  params?: TranslationParams,
): string {
  const dict = locales[locale] ?? locales[DEFAULT_LOCALE];
  const value = dict.errors[code] ?? locales.en.errors[code] ?? code;
  return interpolate(value, params);
}

export function formatStatus(locale: LocaleId, status: ReadingStatus): string {
  const dict = locales[locale] ?? locales[DEFAULT_LOCALE];
  return dict.status[status];
}

export { ru, en };
