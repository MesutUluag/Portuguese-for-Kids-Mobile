import React from 'react';
import { Text } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';
import { kidsWords } from '@/core/data/index';
import {
  BLOCKED_WIKI_TERMS,
  EXCLUDED_WIKI_CATEGORIES,
  resolveWikiArticle,
  shouldSkipWikiImage,
} from '@/core/utils/wikiImagePolicy';
import {
  __resetWikiImageCacheForTests,
  useWikiImage,
} from '@/utils/useWikiImage';

const mockGetJSON = jest.fn();
const mockSetJSON = jest.fn();

jest.mock('@/utils/storage', () => ({
  STORAGE_KEYS: {
    WIKI_IMAGE_CACHE: 'pfk_wiki_image_cache_v1',
  },
  getJSON: (...args: unknown[]) => mockGetJSON(...args),
  setJSON: (...args: unknown[]) => mockSetJSON(...args),
}));

function Probe({ term, category }: { term: string; category?: string }) {
  const url = useWikiImage(term, category);
  return <Text testID="wiki-url">{url ?? 'EMOJI_FALLBACK'}</Text>;
}

describe('wikiImagePolicy', () => {
  it('excludes abstract categories and explicit blocklist terms including "quickly"', () => {
    expect(EXCLUDED_WIKI_CATEGORIES.has('Adverbs')).toBe(true);
    expect(EXCLUDED_WIKI_CATEGORIES.has('Verbs')).toBe(true);
    expect(EXCLUDED_WIKI_CATEGORIES.has('Prepositions')).toBe(true);
    expect(EXCLUDED_WIKI_CATEGORIES.has('Pronouns')).toBe(true);
    expect(BLOCKED_WIKI_TERMS.has('quickly')).toBe(true);

    // The exact tester-reported word: depressa ("quickly / fast", Adverbs)
    expect(resolveWikiArticle('quickly / fast', 'Adverbs')).toBeNull();
    expect(resolveWikiArticle('quickly / fast')).toBeNull();
    expect(resolveWikiArticle('quickly')).toBeNull();
    expect(shouldSkipWikiImage('Quickly')).toBe(true);

    // Other abstract words (with and without category)
    expect(resolveWikiArticle('to run', 'Verbs')).toBeNull();
    expect(resolveWikiArticle('to bother')).toBeNull();
    expect(resolveWikiArticle('of / by / from', 'Prepositions')).toBeNull();
    expect(resolveWikiArticle('always', 'Adverbs')).toBeNull();
    expect(resolveWikiArticle('07:00 - wake up', 'Time')).toBeNull();
  });

  it('skips Wikipedia lookup for every kidsWords entry in an excluded abstract category', () => {
    const abstractWords = kidsWords.filter((w) =>
      EXCLUDED_WIKI_CATEGORIES.has(w.category),
    );
    expect(abstractWords.length).toBeGreaterThan(100);

    for (const word of abstractWords) {
      expect(resolveWikiArticle(word.en, word.category)).toBeNull();
      expect(resolveWikiArticle(word.en)).toBeNull();
    }
  });

  it('resolves concrete visual vocabulary terms and curated overrides normally', () => {
    expect(resolveWikiArticle('dog', 'Animals')).toBe('Dog');
    expect(resolveWikiArticle('apple', 'Food & Drink')).toBe('Apple');
    expect(resolveWikiArticle('fast / quick', 'Adjectives')).toBe('Cheetah');
    expect(resolveWikiArticle('house / home', 'Home')).toBe('House');
    expect(resolveWikiArticle('red', 'Colours')).toBe('Tomato');
    expect(resolveWikiArticle('library', 'School')).toBe('Library');
    expect(resolveWikiArticle('sun', 'Weather')).toBe('Sun');
    // Unmapped concrete term falls back to its first word
    expect(resolveWikiArticle('strawberry', 'Food & Drink')).toBe('strawberry');
    expect(resolveWikiArticle('tree')).toBe('tree');
  });
});

describe('useWikiImage hook', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    __resetWikiImageCacheForTests();
    jest.clearAllMocks();
    mockGetJSON.mockResolvedValue(null);
    mockSetJSON.mockResolvedValue(undefined);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns null without calling fetch for depressa ("quickly / fast") even if stale cache exists on disk', async () => {
    mockGetJSON.mockResolvedValue({
      'quickly / fast': 'https://upload.wikimedia.org/quickly-bubble-tea.jpg',
    });
    const mockFetch = jest.fn();
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await render(<Probe term="quickly / fast" category="Adverbs" />);

    expect(screen.getByTestId('wiki-url').props.children).toBe('EMOJI_FALLBACK');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns null without calling fetch when called with bare "quickly" and no category', async () => {
    const mockFetch = jest.fn();
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await render(<Probe term="quickly" />);

    expect(screen.getByTestId('wiki-url').props.children).toBe('EMOJI_FALLBACK');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('fetches and returns a Wikipedia thumbnail URL for concrete noun words', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        thumbnail: { source: 'https://upload.wikimedia.org/dog.jpg' },
      }),
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await render(<Probe term="dog" category="Animals" />);

    await waitFor(() => {
      expect(screen.getByTestId('wiki-url').props.children).toBe(
        'https://upload.wikimedia.org/dog.jpg',
      );
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0]?.[0])).toContain('/page/summary/Dog');
  });
});
