const MYMEMORY_TIMEOUT_MS = 2500;
const translationCache = new Map<string, string>();

interface MyMemoryResponse {
  responseStatus?: number;
  responseData?: {
    translatedText?: string;
  };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    })
    .replace(/&#(\d+);/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    })
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function isMyMemoryErrorText(text: string): boolean {
  const upper = text.toUpperCase();
  return (
    upper.includes('MYMEMORY WARNING') ||
    upper.includes('INVALID LANGUAGE PAIR') ||
    upper.includes('QUERY LENGTH LIMIT')
  );
}

/**
 * Fallback translator for legacy story responses that lack a native `tr` field.
 * Translates an English sentence to Turkish using the free MyMemory API,
 * caches results in memory, and falls back cleanly to the original text offline.
 */
export async function translateToTurkish(text: string): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const cached = translationCache.get(trimmed);
  if (cached !== undefined) {
    return cached;
  }

  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed)}&langpair=en|tr`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MYMEMORY_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return text;
    }
    const data = (await res.json()) as MyMemoryResponse;
    const rawTranslated = data.responseData?.translatedText?.trim();
    if (
      data.responseStatus !== 200 ||
      !rawTranslated ||
      isMyMemoryErrorText(rawTranslated)
    ) {
      return text;
    }
    const translated = decodeHtmlEntities(rawTranslated);
    translationCache.set(trimmed, translated);
    return translated;
  } catch (err) {
    console.warn('[translate] MyMemory translation unavailable, showing English:', err);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function __clearTranslationCacheForTests(): void {
  translationCache.clear();
}
