export type Locale = 'en' | 'zh-CN'
export const DEFAULT_LOCALE: Locale
export const SUPPORTED_LOCALES: readonly Locale[]
export function resolveLocale(value?: string | null): Locale
export function catalogFor(locale?: string | null): Record<string, string>
export function translator(
  locale?: string | null
): (key: string, values?: Record<string, string | number>) => string
