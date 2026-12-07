import {
  __clearTranslationCacheForTests,
  translateToTurkish,
} from '@/utils/translate';

describe('translateToTurkish fallback', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    __clearTranslationCacheForTests();
    jest.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('decodes named and numeric HTML entities and caches successful translations', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        responseStatus: 200,
        responseData: {
          translatedText: 'Lizbon&#x27;da &#231;ok g&#252;zel &amp; &quot;harika&quot;',
        },
      }),
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const first = await translateToTurkish('Nice in Lisbon');
    expect(first).toBe('Lizbon\'da çok güzel & "harika"');

    const second = await translateToTurkish('Nice in Lisbon');
    expect(second).toBe(first);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects MyMemory warning banners and returns original text', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        responseStatus: 200,
        responseData: {
          translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.',
        },
      }),
    }) as unknown as typeof fetch;

    const result = await translateToTurkish('Good morning, teacher!');
    expect(result).toBe('Good morning, teacher!');
  });

  it('returns original text cleanly when network fetch throws', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;

    const result = await translateToTurkish('Good morning!');
    expect(result).toBe('Good morning!');
    warnSpy.mockRestore();
  });
});
