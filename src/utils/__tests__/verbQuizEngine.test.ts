import {
  adverbByWord,
  adverbQuizSentences,
  articleQuizSentences,
  prepGroupByWord,
  prepQuizSentences,
  verbConjugations,
  verbQuizSentences,
} from '@/core/data/index';
import {
  buildQuizRound,
  calculateGame9Stars,
  IRREGULAR_QUIZ_VERBS,
  scoreGame9Question,
  type QuizTopicFilter,
  type VerbQuizLevelFilter,
} from '@/core/utils/verbQuizEngine';

describe('verbQuizEngine (Game 9 synced core)', () => {
  it('contains 350 unique, alcohol-free European Portuguese questions with valid modal targets', () => {
    const allIds = new Set<string>();
    const alcoholPattern = /\b(vinho|cerveja|álcool|licor|whisky|wine|beer|şarap|bira|alkol)\b/i;

    for (const s of verbQuizSentences) {
      expect(allIds.has(s.id)).toBe(false);
      allIds.add(s.id);
      expect(verbConjugations[s.verb]).toBeDefined();
      expect(alcoholPattern.test(`${s.before} ${s.after} ${s.en} ${s.tr}`)).toBe(false);
    }

    for (const s of prepQuizSentences) {
      expect(allIds.has(s.id)).toBe(false);
      allIds.add(s.id);
      expect(s.modalKey).toBeDefined();
      expect(prepGroupByWord[s.modalKey!]).toBeDefined();
      expect(alcoholPattern.test(`${s.before} ${s.answer} ${s.after} ${s.en} ${s.tr}`)).toBe(false);
    }

    for (const s of adverbQuizSentences) {
      expect(allIds.has(s.id)).toBe(false);
      allIds.add(s.id);
      expect(s.modalKey).toBeDefined();
      expect(adverbByWord[s.modalKey!]).toBeDefined();
      expect(alcoholPattern.test(`${s.before} ${s.answer} ${s.after} ${s.en} ${s.tr}`)).toBe(false);
    }

    for (const s of articleQuizSentences) {
      expect(allIds.has(s.id)).toBe(false);
      allIds.add(s.id);
      expect(s.modalKey).toBeUndefined();
      expect(alcoholPattern.test(`${s.before} ${s.answer} ${s.after} ${s.en} ${s.tr}`)).toBe(false);
    }

    expect(allIds.size).toBe(350);
    expect(verbQuizSentences).toHaveLength(200);
    expect(prepQuizSentences).toHaveLength(50);
    expect(adverbQuizSentences).toHaveLength(50);
    expect(articleQuizSentences).toHaveLength(50);
    expect(IRREGULAR_QUIZ_VERBS.size).toBeGreaterThan(20);
  });

  it('draws 10 valid 4-option non-repeating questions across all 18 filter combinations', () => {
    const levels: VerbQuizLevelFilter[] = ['all', 'a1', 'a2'];
    const topics: QuizTopicFilter[] = [
      'all',
      'verbs',
      'irregular_verbs',
      'prepositions',
      'adverbs',
      'articles',
    ];

    for (const topic of topics) {
      for (const level of levels) {
        const round1 = buildQuizRound({ level, topic }, 10, new Set());
        expect(round1.questions).toHaveLength(10);
        expect(round1.poolSize).toBeGreaterThanOrEqual(25);

        for (const q of round1.questions) {
          expect(q.options).toHaveLength(4);
          expect(new Set(q.options.map((o) => o.toLowerCase())).size).toBe(4);
          expect(q.options).toContain(q.correctAnswer);

          if (q.category === 'article') {
            expect(q.modal).toBeNull();
          } else {
            expect(q.modal).not.toBeNull();
          }
        }

        const seen = new Set(round1.questions.map((q) => q.id));
        const round2 = buildQuizRound({ level, topic }, 10, seen);
        expect(round2.questions).toHaveLength(10);
        const repeated = round2.questions.filter((q) => seen.has(q.id));
        expect(repeated).toHaveLength(0);
      }
    }
  });

  it('scores first-try full, second-try half, and third/fourth-try zero, plus star tiers', () => {
    expect(scoreGame9Question('a1', 0)).toBe(8);
    expect(scoreGame9Question('a1', 1)).toBe(4);
    expect(scoreGame9Question('a1', 2)).toBe(0);
    expect(scoreGame9Question('a1', 3)).toBe(0);

    expect(scoreGame9Question('a2', 0)).toBe(10);
    expect(scoreGame9Question('a2', 1)).toBe(5);
    expect(scoreGame9Question('a2', 2)).toBe(0);
    expect(scoreGame9Question('a2', 3)).toBe(0);

    expect(calculateGame9Stars(10, 10)).toBe(3);
    expect(calculateGame9Stars(9, 10)).toBe(3);
    expect(calculateGame9Stars(8, 10)).toBe(2);
    expect(calculateGame9Stars(7, 10)).toBe(2);
    expect(calculateGame9Stars(4, 10)).toBe(1);
    expect(calculateGame9Stars(3, 10)).toBe(0);
    expect(calculateGame9Stars(0, 0)).toBe(0);
  });
});
