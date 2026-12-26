import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Game9 } from '@/components/Game9';
import type { QuizQuestion } from '@/core/utils/verbQuizEngine';
import * as quizEngine from '@/core/utils/verbQuizEngine';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual(
    '@react-native-async-storage/async-storage/jest/async-storage-mock',
  ),
);

jest.mock('react-native-reanimated', () => {
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: {
      View: RN.View,
      Text: RN.Text,
    },
    useSharedValue: (init: number) => ({
      value: init,
      get: () => init,
      set: jest.fn(),
    }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useReducedMotion: () => false,
    cancelAnimation: jest.fn(),
    withTiming: (toValue: number) => toValue,
    withSpring: (toValue: number) => toValue,
    withSequence: (...vals: number[]) => vals[vals.length - 1] ?? 0,
  };
});

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: {
    Success: 'success',
    Warning: 'warning',
    Error: 'error',
  },
}));

const mockSpeakAndSchedule = jest.fn();
const mockCancelSpeech = jest.fn();
const mockSpeakText = jest.fn();

jest.mock('@/audio/speech', () => ({
  speakText: (...args: unknown[]) => mockSpeakText(...args),
  speakAndSchedule: (
    text: string,
    opts: {
      language?: 'en' | 'tr';
      rate?: number;
      minDelayMs?: number;
      postSpeechPauseMs?: number;
      fallbackMs?: number;
      onAdvance: () => void;
    },
  ) => {
    mockSpeakAndSchedule(text, opts);
    const timer = setTimeout(opts.onAdvance, 500);
    return () => clearTimeout(timer);
  },
  cancelSpeech: () => mockCancelSpeech(),
}));

const VERB_QUESTION: QuizQuestion = {
  id: 'test-verb-1',
  category: 'verb',
  level: 'a1',
  captionEn: 'Presente',
  captionTr: 'Presente',
  before: 'Nós ',
  after: ' o trabalho.',
  en: 'We do the work.',
  tr: 'Biz işi yapıyoruz.',
  correctAnswer: 'fazemos',
  options: ['faço', 'fazes', 'faz', 'fazemos'],
  modal: { type: 'verb', verb: 'fazer', initialLevel: 'a1' },
  dedupKey: 'verb:fazer',
};

const ARTICLE_QUESTION: QuizQuestion = {
  id: 'test-art-1',
  category: 'article',
  level: 'a2',
  captionEn: 'Articles',
  captionTr: 'Artikeller',
  before: 'A mãe guarda ',
  after: ' leite no frigorífico.',
  en: 'Mum keeps the milk in the fridge.',
  tr: 'Anne sütü buzdolabında saklıyor.',
  correctAnswer: 'o',
  options: ['o', 'a', 'os', 'as'],
  modal: null,
  dedupKey: 'article:o',
};

describe('Game9 (Quiz)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('hides translation until toggled, opens verb conjugation modal, hides book button for articles, and speaks full solved sentence', async () => {
    jest.useFakeTimers();
    jest.spyOn(quizEngine, 'buildQuizRound').mockReturnValue({
      questions: [VERB_QUESTION, ARTICLE_QUESTION],
      cycleReset: false,
      poolSize: 2,
    });

    const onScore = jest.fn();
    const view = await render(<Game9 language="tr" score={12} onScore={onScore} />);

    await waitFor(() => {
      expect(screen.getByText('fazemos')).toBeTruthy();
    });

    // Translation starts hidden behind ------; tapping placeholder or eye toggles it
    expect(screen.queryByText('Biz işi yapıyoruz.')).toBeNull();
    await fireEvent.press(screen.getByText('------'));
    expect(screen.getByText('Biz işi yapıyoruz.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Çeviriyi gizle'));
    expect(screen.queryByText('Biz işi yapıyoruz.')).toBeNull();
    const showBtns = screen.getAllByLabelText('Çeviriyi göster');
    await fireEvent.press(showBtns[showBtns.length - 1]!);
    expect(screen.getByText('Biz işi yapıyoruz.')).toBeTruthy();

    // Book icon exists for verb question and opens ConjugationModal
    await fireEvent.press(screen.getByLabelText('Fiil çekim detaylarını aç'));
    expect(screen.getByText(/FAZER: Conjugações/i)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Kapat'));

    // First wrong attempt -> stays on question, no score yet
    await fireEvent.press(screen.getByLabelText('faço'));
    expect(onScore).not.toHaveBeenCalled();

    // Second attempt correct -> A1 half points (+4) and full sentence spoken
    await fireEvent.press(screen.getByLabelText('fazemos'));
    expect(onScore).toHaveBeenCalledWith(4);
    expect(mockSpeakAndSchedule).toHaveBeenCalledWith(
      'Nós fazemos o trabalho.',
      expect.objectContaining({ language: 'tr', rate: 0.65 }),
    );

    // Advances to question 2 (Article) after speech finishes; translation resets hidden; NO book button
    await act(async () => {
      jest.advanceTimersByTime(600);
    });

    expect(screen.getByText('2/2')).toBeTruthy();
    expect(screen.queryByText('Anne sütü buzdolabında saklıyor.')).toBeNull();
    expect(screen.queryByLabelText('Fiil çekim detaylarını aç')).toBeNull();
    expect(screen.queryByLabelText('Edat detaylarını aç')).toBeNull();
    expect(screen.queryByLabelText('Zarf kullanım örneklerini aç')).toBeNull();

    // Two wrong attempts on A2 article -> 3rd attempt yields 0 points (onScore NOT called again)
    await fireEvent.press(screen.getByLabelText('a'));
    await fireEvent.press(screen.getByLabelText('os'));
    await fireEvent.press(screen.getByLabelText('o'));
    expect(onScore).toHaveBeenCalledTimes(1);
    expect(mockSpeakAndSchedule).toHaveBeenLastCalledWith(
      'A mãe guarda o leite no frigorífico.',
      expect.objectContaining({ language: 'tr', rate: 0.65 }),
    );

    // Finishes round -> shows summary screen
    await act(async () => {
      jest.advanceTimersByTime(600);
    });
    expect(screen.getByText('Yeni 10 Soru Oyna')).toBeTruthy();

    view.unmount();
    expect(mockCancelSpeech).toHaveBeenCalled();
  });

  it('switches level and topic via native picker modals', async () => {
    const buildSpy = jest.spyOn(quizEngine, 'buildQuizRound').mockReturnValue({
      questions: [VERB_QUESTION],
      cycleReset: false,
      poolSize: 50,
    });

    await render(<Game9 language="en" score={0} onScore={jest.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('fazemos')).toBeTruthy();
    });

    await fireEvent.press(screen.getByLabelText('Select topic'));
    await fireEvent.press(screen.getByLabelText('Articles'));

    await waitFor(() => {
      expect(buildSpy).toHaveBeenCalledWith(
        { level: 'all', topic: 'articles' },
        10,
        expect.any(Set),
      );
    });

    await fireEvent.press(screen.getByLabelText('Select level'));
    await fireEvent.press(screen.getByLabelText('A2'));

    await waitFor(() => {
      expect(buildSpy).toHaveBeenCalledWith(
        { level: 'a2', topic: 'articles' },
        10,
        expect.any(Set),
      );
    });

    // Re-selecting the already active level closes the picker without resetting the round
    const callCountAfterChange = buildSpy.mock.calls.length;
    await fireEvent.press(screen.getByLabelText('Select level'));
    await fireEvent.press(screen.getByLabelText('A2'));
    expect(buildSpy.mock.calls.length).toBe(callCountAfterChange);
  });
});
