import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { resolveWikiArticle } from '@/core/utils/wikiImagePolicy';
import { getJSON, setJSON, STORAGE_KEYS } from '@/utils/storage';

const FETCHED_NO_IMAGE = '__NO_IMAGE__';
const MAX_PERSISTED_CACHE_ENTRIES = 350;
export const WIKI_USER_AGENT =
  'PortugueseForKids/1.0 (https://mesutuluag.github.io/Portugese-for-Kids/)';

const memoryCache: Record<string, string> = {};
let diskHydrated = false;
let diskHydrationPromise: Promise<void> | null = null;
let diskPersistTimer: ReturnType<typeof setTimeout> | null = null;

function isStringRecord(val: unknown): val is Record<string, string> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false;
  return Object.values(val).every((v) => typeof v === 'string');
}

async function ensureDiskCacheHydrated(): Promise<void> {
  if (diskHydrated) return;
  if (diskHydrationPromise) {
    return diskHydrationPromise;
  }

  diskHydrationPromise = (async () => {
    const stored = await getJSON<Record<string, string>>(
      STORAGE_KEYS.WIKI_IMAGE_CACHE,
      isStringRecord,
    );
    if (stored) {
      for (const [k, v] of Object.entries(stored)) {
        // Evict previously persisted entries for abstract/blocked terms (e.g. "quickly / fast")
        if (!(k in memoryCache) && resolveWikiArticle(k) !== null) {
          memoryCache[k] = v;
        }
      }
    }
    diskHydrated = true;
    diskHydrationPromise = null;
  })();

  return diskHydrationPromise;
}

function schedulePersistCache(): void {
  if (diskPersistTimer) return;
  diskPersistTimer = setTimeout(() => {
    diskPersistTimer = null;
    const entries = Object.entries(memoryCache).filter(
      ([k, v]) => v !== FETCHED_NO_IMAGE && resolveWikiArticle(k) !== null,
    );
    const trimmed =
      entries.length > MAX_PERSISTED_CACHE_ENTRIES
        ? Object.fromEntries(entries.slice(-MAX_PERSISTED_CACHE_ENTRIES))
        : Object.fromEntries(entries);
    void setJSON(STORAGE_KEYS.WIKI_IMAGE_CACHE, trimmed);
  }, 1500);
}

/** Test-only helper to reset module-level memory and hydration state between tests. */
export function __resetWikiImageCacheForTests(): void {
  for (const key of Object.keys(memoryCache)) {
    delete memoryCache[key];
  }
  diskHydrated = false;
  diskHydrationPromise = null;
  if (diskPersistTimer) {
    clearTimeout(diskPersistTimer);
    diskPersistTimer = null;
  }
}

/**
 * Resolves a child-friendly Wikipedia thumbnail URL for an English vocabulary term,
 * backed by in-memory + AsyncStorage URL caching. Skips abstract categories and
 * blocked terms (via shared `wikiImagePolicy`) so cards fall back to their curated emoji.
 */
export function useWikiImage(term: string, category?: string): string | null {
  const keyword = resolveWikiArticle(term, category);
  const [resolved, setResolved] = useState<{ term: string; url: string | null }>({
    term: '',
    url: null,
  });

  useEffect(() => {
    if (!keyword) return undefined;

    let cancelled = false;

    void (async () => {
      await ensureDiskCacheHydrated();
      if (cancelled) return;

      if (term in memoryCache) {
        const cached = memoryCache[term];
        setResolved({
          term,
          url: !cached || cached === FETCHED_NO_IMAGE ? null : cached,
        });
        return;
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Api-User-Agent': WIKI_USER_AGENT,
      };
      if (Platform.OS !== 'web') {
        headers['User-Agent'] = WIKI_USER_AGENT;
      }
      try {
        const res = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(keyword)}`,
          { headers },
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data: unknown = await res.json();
        if (cancelled) return;

        let imgUrl: string | null = null;
        if (typeof data === 'object' && data !== null) {
          const rec = data as {
            thumbnail?: { source?: unknown } | null;
            originalimage?: { source?: unknown } | null;
          };
          const thumb =
            typeof rec.thumbnail?.source === 'string' ? rec.thumbnail.source : null;
          const orig =
            typeof rec.originalimage?.source === 'string' &&
            !/\.svg(?:$|\?)/i.test(rec.originalimage.source)
              ? rec.originalimage.source
              : null;
          imgUrl = thumb ?? orig;
        }

        memoryCache[term] = imgUrl ?? FETCHED_NO_IMAGE;
        if (imgUrl) {
          schedulePersistCache();
        }
        setResolved({ term, url: imgUrl });
      } catch {
        if (cancelled) return;
        // Do not poison memoryCache on transient network or HTTP failures so future retries can succeed
        setResolved({ term, url: null });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [term, keyword]);

  if (!keyword) return null;
  if (term in memoryCache) {
    const val = memoryCache[term];
    return !val || val === FETCHED_NO_IMAGE ? null : val;
  }
  return resolved.term === term ? resolved.url : null;
}
