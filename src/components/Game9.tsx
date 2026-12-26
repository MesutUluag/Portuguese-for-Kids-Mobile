import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  BookOpen,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  RotateCcw,
  X,
} from 'lucide-react-native';
import { cancelSpeech, speakAndSchedule } from '@/audio/speech';
import { GameScoreBadge } from '@/commons/GameScoreBadge';
import { AdverbModal } from '@/components/AdverbModal';
import { ConjugationModal } from '@/components/ConjugationModal';
import type { GameProps } from '@/components/Game1';
import { PrepositionModal } from '@/components/PrepositionModal';
import {
  buildQuizRound,
  calculateGame9Stars,
  scoreGame9Question,
  VERB_QUIZ_ROUND_SIZE,
  type QuizQuestion,
  type QuizTopicFilter,
  type VerbQuizLevelFilter,
} from '@/core/utils/verbQuizEngine';
import { colors, radii, shadows, spacing, touchTargets } from '@/theme/tokens';
import { getJSON, quizSeenKey, setJSON } from '@/utils/storage';

const GAME9_INDIGO = '#4f46e5';
const GAME9_INDIGO_DARK = '#3730a3';
const GAME9_INDIGO_LIGHT = '#e0e7ff';
const GAME9_INDIGO_SOFT = '#eef2ff';
const GAME9_SENTENCE_SPEECH_RATE = 0.65;

const LEVEL_OPTIONS: readonly VerbQuizLevelFilter[] = ['all', 'a1', 'a2'];
const TOPIC_OPTIONS: readonly QuizTopicFilter[] = [
  'all',
  'verbs',
  'irregular_verbs',
  'prepositions',
  'adverbs',
  'articles',
];

interface RoundState {
  level: VerbQuizLevelFilter;
  topic: QuizTopicFilter;
  questions: QuizQuestion[];
}

interface WrongFlashState {
  opt: string;
  nonce: number;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function getLevelLabel(
  level: VerbQuizLevelFilter,
  isVerbOnlyTopic: boolean,
  isTr: boolean,
): string {
  if (level === 'all') return 'A1 + A2';
  if (level === 'a1') return isVerbOnlyTopic ? 'A1 · Presente' : 'A1';
  return isVerbOnlyTopic ? (isTr ? 'A2 · Geçmiş' : 'A2 · Past') : 'A2';
}

function getTopicLabel(topic: QuizTopicFilter, isTr: boolean): string {
  switch (topic) {
    case 'all':
      return isTr ? 'Karışık' : 'All Topics';
    case 'verbs':
      return isTr ? 'Tüm Fiiller' : 'All Verbs';
    case 'irregular_verbs':
      return isTr ? 'Düzensiz Fiiller' : 'Irregular Verbs';
    case 'prepositions':
      return isTr ? 'Edatlar' : 'Prepositions';
    case 'adverbs':
      return isTr ? 'Zarflar' : 'Adverbs';
    case 'articles':
      return isTr ? 'Artikeller' : 'Articles';
  }
}

interface OptionButtonProps {
  label: string;
  isCorrect: boolean;
  isWrong: boolean;
  wrongNonce: number;
  isDimmed: boolean;
  disabled: boolean;
  reduceMotion: boolean;
  onPress: () => void;
}

const OptionButton = React.memo(function OptionButton({
  label,
  isCorrect,
  isWrong,
  wrongNonce,
  isDimmed,
  disabled,
  reduceMotion,
  onPress,
}: OptionButtonProps) {
  const translateX = useSharedValue(0);
  const scale = useSharedValue(1);

  useEffect(() => {
    if (!isWrong || reduceMotion) {
      translateX.value = 0;
      return;
    }
    translateX.value = withSequence(
      withTiming(-7, { duration: 55 }),
      withTiming(7, { duration: 55 }),
      withTiming(-5, { duration: 50 }),
      withTiming(5, { duration: 50 }),
      withTiming(0, { duration: 45 }),
    );
    return () => {
      cancelAnimation(translateX);
    };
  }, [isWrong, wrongNonce, reduceMotion, translateX]);

  useEffect(() => {
    if (!isCorrect || reduceMotion) {
      scale.value = 1;
      return;
    }
    scale.value = withSequence(
      withSpring(1.06, { damping: 10, stiffness: 260 }),
      withSpring(1, { damping: 14, stiffness: 220 }),
    );
    return () => {
      cancelAnimation(scale);
    };
  }, [isCorrect, reduceMotion, scale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.optCell, animStyle]}>
      <Pressable
        disabled={disabled}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        style={({ pressed }) => [
          styles.optBtn,
          isCorrect && styles.optBtnCorrect,
          isWrong && styles.optBtnWrong,
          isDimmed && styles.optBtnDimmed,
          pressed && !disabled && !isWrong && !isCorrect && styles.optBtnPressed,
        ]}
      >
        <Text
          style={[
            styles.optText,
            (isCorrect || isWrong) && styles.optTextLight,
          ]}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.25}
        >
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

export function Game9({
  language,
  onScore,
  score = 0,
  recentGain = null,
  gainKey = 0,
}: GameProps): React.ReactElement {
  const isTr = language === 'tr';
  const reduceMotion = useReducedMotion();

  const [levelFilter, setLevelFilter] = useState<VerbQuizLevelFilter>('all');
  const [topicFilter, setTopicFilter] = useState<QuizTopicFilter>('all');
  const [round, setRound] = useState<RoundState | null>(null);
  const [qIndex, setQIndex] = useState(0);
  const [solved, setSolved] = useState(false);
  const [wrongFlash, setWrongFlash] = useState<WrongFlashState | null>(null);
  const [showTranslation, setShowTranslation] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState<'level' | 'topic' | null>(null);
  const [roundDone, setRoundDone] = useState(false);
  const [roundPoints, setRoundPoints] = useState(0);
  const [firstTryCount, setFirstTryCount] = useState(0);

  const mountedRef = useRef(true);
  const langRef = useRef(language);
  const roundRequestIdRef = useRef(0);
  const solvedRef = useRef(false);
  const mistakesRef = useRef(0);
  const wrongNonceRef = useRef(0);
  const cancelAdvanceRef = useRef<(() => void) | null>(null);
  const wrongTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    langRef.current = language;
  }, [language]);

  const clearPendingTimers = useCallback(() => {
    if (cancelAdvanceRef.current) {
      cancelAdvanceRef.current();
      cancelAdvanceRef.current = null;
    }
    if (wrongTimerRef.current !== null) {
      clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = null;
    }
  }, []);

  const hydrateRound = useCallback(
    (nextLevel: VerbQuizLevelFilter, nextTopic: QuizTopicFilter) => {
      const requestId = ++roundRequestIdRef.current;
      void (async () => {
        const key = quizSeenKey(nextLevel, nextTopic);
        const stored = await getJSON<string[]>(key, isStringArray);
        if (!mountedRef.current || requestId !== roundRequestIdRef.current) {
          return;
        }
        const seen = new Set(stored ?? []);
        const { questions, cycleReset } = buildQuizRound(
          { level: nextLevel, topic: nextTopic },
          VERB_QUIZ_ROUND_SIZE,
          seen,
        );
        const nextSeen = cycleReset ? new Set<string>() : new Set(seen);
        for (const q of questions) {
          nextSeen.add(q.id);
        }
        setRound({ level: nextLevel, topic: nextTopic, questions });
        void setJSON(key, [...nextSeen]);
      })();
    },
    [],
  );

  const loadAndStartRound = useCallback(
    (nextLevel: VerbQuizLevelFilter, nextTopic: QuizTopicFilter) => {
      clearPendingTimers();
      cancelSpeech();
      solvedRef.current = false;
      mistakesRef.current = 0;

      setRound(null);
      setQIndex(0);
      setSolved(false);
      setWrongFlash(null);
      setShowTranslation(false);
      setModalOpen(false);
      setPickerOpen(null);
      setRoundDone(false);
      setRoundPoints(0);
      setFirstTryCount(0);

      hydrateRound(nextLevel, nextTopic);
    },
    [clearPendingTimers, hydrateRound],
  );

  useEffect(() => {
    mountedRef.current = true;
    hydrateRound('all', 'all');
    return () => {
      mountedRef.current = false;
      roundRequestIdRef.current += 1;
      clearPendingTimers();
      cancelSpeech();
    };
  }, [clearPendingTimers, hydrateRound]);

  const handleLevelSelect = (nextLevel: VerbQuizLevelFilter) => {
    if (nextLevel === levelFilter) {
      setPickerOpen(null);
      return;
    }
    setLevelFilter(nextLevel);
    loadAndStartRound(nextLevel, topicFilter);
  };

  const handleTopicSelect = (nextTopic: QuizTopicFilter) => {
    if (nextTopic === topicFilter) {
      setPickerOpen(null);
      return;
    }
    setTopicFilter(nextTopic);
    loadAndStartRound(levelFilter, nextTopic);
  };

  const questions = round?.questions ?? [];
  const totalQuestions = questions.length;
  const currentQuestion: QuizQuestion | undefined = questions[qIndex];
  const isVerbOnlyTopic =
    topicFilter === 'verbs' || topicFilter === 'irregular_verbs';

  const handleOptionPress = (opt: string) => {
    if (
      !currentQuestion ||
      solved ||
      solvedRef.current ||
      modalOpen ||
      pickerOpen !== null ||
      roundDone ||
      wrongFlash?.opt === opt
    ) {
      return;
    }

    if (wrongTimerRef.current !== null) {
      clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = null;
    }

    if (opt === currentQuestion.correctAnswer) {
      solvedRef.current = true;
      const mistakes = mistakesRef.current;
      const pts = scoreGame9Question(currentQuestion.level, mistakes);

      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);

      setSolved(true);
      setWrongFlash(null);
      setRoundPoints((prev) => prev + pts);
      if (mistakes === 0) {
        setFirstTryCount((prev) => prev + 1);
      }
      if (pts > 0) {
        onScore?.(pts);
      }

      const isLastQuestion = qIndex + 1 >= totalQuestions;
      const fullSentence = `${currentQuestion.before}${currentQuestion.correctAnswer}${currentQuestion.after}`
        .replace(/\s+/g, ' ')
        .trim();
      const fallbackMs = Math.max(
        6000,
        Math.min(14000, fullSentence.length * 165 + 2200),
      );

      cancelAdvanceRef.current = speakAndSchedule(fullSentence, {
        language: langRef.current,
        rate: GAME9_SENTENCE_SPEECH_RATE,
        minDelayMs: 650,
        postSpeechPauseMs: 350,
        fallbackMs,
        onAdvance: () => {
          cancelAdvanceRef.current = null;
          if (!mountedRef.current) return;
          if (isLastQuestion) {
            setRoundDone(true);
            return;
          }
          solvedRef.current = false;
          mistakesRef.current = 0;
          setQIndex((prev) => prev + 1);
          setSolved(false);
          setWrongFlash(null);
          setShowTranslation(false);
          setModalOpen(false);
        },
      });
    } else {
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Error,
      ).catch(() => undefined);
      mistakesRef.current += 1;
      wrongNonceRef.current += 1;
      setWrongFlash({ opt, nonce: wrongNonceRef.current });
      wrongTimerRef.current = setTimeout(() => {
        wrongTimerRef.current = null;
        if (mountedRef.current) {
          setWrongFlash(null);
        }
      }, 550);
    }
  };

  const stars = calculateGame9Stars(firstTryCount, totalQuestions);
  const resultHeading =
    stars >= 3
      ? isTr
        ? 'Mükemmel!'
        : 'Excellent!'
      : stars === 2
        ? isTr
          ? 'Harika İş!'
          : 'Great Job!'
        : stars === 1
          ? isTr
            ? 'Güzel İlerleme!'
            : 'Nice Progress!'
          : isTr
            ? 'İyi Pratik! 💪'
            : 'Good Practice! 💪';

  const translationText = currentQuestion
    ? isTr
      ? currentQuestion.tr
      : currentQuestion.en
    : '';
  const translationToggleLabel = showTranslation
    ? isTr
      ? 'Çeviriyi gizle'
      : 'Hide translation'
    : isTr
      ? 'Çeviriyi göster'
      : 'Show translation';

  const modalButtonLabel =
    currentQuestion?.modal?.type === 'preposition'
      ? isTr
        ? 'Edat detaylarını aç'
        : 'Open preposition details'
      : currentQuestion?.modal?.type === 'adverb'
        ? isTr
          ? 'Zarf kullanım örneklerini aç'
          : 'Open adverb examples'
        : isTr
          ? 'Fiil çekim detaylarını aç'
          : 'Open verb conjugation details';

  const sentenceParts = React.useMemo(() => {
    if (!currentQuestion) {
      return {
        beforeWords: [] as string[],
        attachedPunct: '',
        afterWords: [] as string[],
      };
    }
    const beforeTrimmed = currentQuestion.before.trim();
    const beforeWords = beforeTrimmed ? beforeTrimmed.split(/\s+/) : [];
    const punctMatch = currentQuestion.after.match(/^([.,?!;:]+)(.*)$/);
    const attachedPunct = punctMatch?.[1] ?? '';
    const afterTrimmed = (punctMatch?.[2] ?? currentQuestion.after).trim();
    const afterWords = afterTrimmed ? afterTrimmed.split(/\s+/) : [];
    return { beforeWords, attachedPunct, afterWords };
  }, [currentQuestion]);

  const sentenceA11yLabel = currentQuestion
    ? `${currentQuestion.before}${solved ? currentQuestion.correctAnswer : isTr ? 'boşluk' : 'blank'}${currentQuestion.after}`
        .replace(/\s+/g, ' ')
        .trim()
    : '';

  const optionRows: [string[], string[]] = currentQuestion
    ? [currentQuestion.options.slice(0, 2), currentQuestion.options.slice(2, 4)]
    : [[], []];

  const progressTotal = totalQuestions > 0 ? totalQuestions : VERB_QUIZ_ROUND_SIZE;

  return (
    <View style={styles.container}>
      {/* Row 1: Compact Single-Row Filters + Inline GameScoreBadge */}
      <View style={styles.headerRow}>
        <View style={styles.filtersRow}>
          <Pressable
            onPress={() => setPickerOpen('level')}
            accessibilityRole="button"
            accessibilityLabel={isTr ? 'Seviye seç' : 'Select level'}
            hitSlop={6}
            style={({ pressed }) => [
              styles.filterPill,
              styles.filterPillLevel,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={styles.filterPillText}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
            >
              {getLevelLabel(levelFilter, isVerbOnlyTopic, isTr)}
            </Text>
            <ChevronDown size={13} strokeWidth={2.5} color="#475569" />
          </Pressable>

          <Pressable
            onPress={() => setPickerOpen('topic')}
            accessibilityRole="button"
            accessibilityLabel={isTr ? 'Konu seç' : 'Select topic'}
            hitSlop={6}
            style={({ pressed }) => [
              styles.filterPill,
              styles.filterPillTopic,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={styles.filterPillText}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
            >
              {getTopicLabel(topicFilter, isTr)}
            </Text>
            <ChevronDown size={13} strokeWidth={2.5} color="#475569" />
          </Pressable>
        </View>

        <View style={styles.headerScoreSlot}>
          <GameScoreBadge
            score={score}
            recentGain={recentGain}
            gainKey={gainKey}
            language={language}
            compact
          />
        </View>
      </View>

      {roundDone ? (
        <View style={styles.resultsBox}>
          <View
            accessible
            accessibilityLabel={
              isTr
                ? `${stars} üzerinden 3 yıldız`
                : `${stars} out of 3 stars`
            }
            style={styles.starsRow}
          >
            {[1, 2, 3].map((idx) => (
              <Text
                key={idx}
                style={[styles.starIcon, idx <= stars && styles.starIconLit]}
              >
                ⭐
              </Text>
            ))}
          </View>

          <Text style={styles.resultsTitle} maxFontSizeMultiplier={1.25}>
            {resultHeading}
          </Text>
          <Text style={styles.resultsSubtitle} maxFontSizeMultiplier={1.25}>
            {isTr
              ? `${totalQuestions} soru tamamlandı · İlk denemede ${firstTryCount} doğru`
              : `${totalQuestions} questions completed · ${firstTryCount} on first try`}
          </Text>

          <View style={styles.resultsStatsRow}>
            <View style={[styles.statBox, styles.statBoxPoints]}>
              <Text style={styles.statLabel} maxFontSizeMultiplier={1.2}>
                {isTr ? 'Kazanılan Puan' : 'Points Earned'}
              </Text>
              <Text style={styles.statValue} maxFontSizeMultiplier={1.2}>
                +{roundPoints} ⭐
              </Text>
            </View>
            <View style={[styles.statBox, styles.statBoxAccuracy]}>
              <Text style={styles.statLabel} maxFontSizeMultiplier={1.2}>
                {isTr ? 'İlk Deneme' : 'First Try'}
              </Text>
              <Text style={styles.statValue} maxFontSizeMultiplier={1.2}>
                {firstTryCount} / {totalQuestions}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => loadAndStartRound(levelFilter, topicFilter)}
            accessibilityRole="button"
            accessibilityLabel={
              isTr ? 'Yeni 10 Soru Oyna' : 'Play 10 More Questions'
            }
            style={({ pressed }) => [
              styles.restartBtn,
              pressed && styles.restartBtnPressed,
            ]}
          >
            <RotateCcw size={18} strokeWidth={2.4} color={colors.white} />
            <Text style={styles.restartBtnText} maxFontSizeMultiplier={1.2}>
              {isTr ? 'Yeni 10 Soru Oyna' : 'Play 10 More Questions'}
            </Text>
          </Pressable>
        </View>
      ) : (
        <>
          {/* Row 2: Full-Width 10-Segment Progress Bar + Counter */}
          <View style={styles.progressRow}>
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={isTr ? 'Sınav ilerlemesi' : 'Quiz progress'}
              accessibilityValue={{
                min: 1,
                max: progressTotal,
                now: Math.min(qIndex + 1, progressTotal),
              }}
              style={styles.progressTrack}
            >
              {Array.from({ length: progressTotal }, (_, idx) => {
                const isDone = idx < qIndex || (idx === qIndex && solved);
                const isActive = idx === qIndex && !solved && currentQuestion !== undefined;
                return (
                  <View
                    key={idx}
                    style={[
                      styles.progressSeg,
                      isDone && styles.progressSegDone,
                      isActive && styles.progressSegActive,
                    ]}
                  />
                );
              })}
            </View>
            <Text style={styles.progressCount} maxFontSizeMultiplier={1.15}>
              {Math.min(qIndex + 1, progressTotal)}/{progressTotal}
            </Text>
          </View>

          {currentQuestion ? (
            <>
              {/* Row 3: Boxless Question Stage + Conditional Book Button + Hidden Translation */}
              <View style={styles.questionStage}>
                {currentQuestion.modal ? (
                  <Pressable
                    onPress={() => setModalOpen(true)}
                    disabled={solved}
                    accessibilityRole="button"
                    accessibilityLabel={modalButtonLabel}
                    accessibilityState={{ disabled: solved }}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.bookBtn,
                      solved && styles.bookBtnDisabled,
                      pressed && !solved && styles.pressed,
                    ]}
                  >
                    <BookOpen size={18} strokeWidth={2.2} color={colors.navy} />
                  </Pressable>
                ) : null}

                <View style={styles.captionWrap}>
                  <Text style={styles.captionText} maxFontSizeMultiplier={1.2}>
                    {isTr
                      ? currentQuestion.captionTr
                      : currentQuestion.captionEn}
                  </Text>
                </View>

                <View
                  accessible
                  accessibilityLabel={sentenceA11yLabel}
                  accessibilityLiveRegion="polite"
                  style={styles.sentenceWrap}
                >
                  {sentenceParts.beforeWords.map((word, idx) => (
                    <Text
                      key={`b-${idx}`}
                      style={styles.sentenceWord}
                      maxFontSizeMultiplier={1.3}
                    >
                      {word}
                    </Text>
                  ))}

                  <View style={styles.blankUnit}>
                    {solved ? (
                      <View style={styles.blankFilledPill}>
                        <Text
                          style={styles.blankFilledText}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.3}
                        >
                          {currentQuestion.correctAnswer}
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.blankLineBox}>
                        <View style={styles.blankUnderline} />
                      </View>
                    )}
                    {sentenceParts.attachedPunct ? (
                      <Text
                        style={styles.sentenceWord}
                        maxFontSizeMultiplier={1.3}
                      >
                        {sentenceParts.attachedPunct}
                      </Text>
                    ) : null}
                  </View>

                  {sentenceParts.afterWords.map((word, idx) => (
                    <Text
                      key={`a-${idx}`}
                      style={styles.sentenceWord}
                      maxFontSizeMultiplier={1.3}
                    >
                      {word}
                    </Text>
                  ))}
                </View>

                <View style={styles.translationRow}>
                  {showTranslation ? (
                    <Text
                      style={styles.translationText}
                      maxFontSizeMultiplier={1.25}
                    >
                      {translationText}
                    </Text>
                  ) : (
                    <Pressable
                      onPress={() => setShowTranslation(true)}
                      accessibilityRole="button"
                      accessibilityLabel={
                        isTr ? 'Çeviriyi göster' : 'Show translation'
                      }
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.translationPlaceholderBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={styles.translationPlaceholderText}
                        maxFontSizeMultiplier={1.2}
                      >
                        ------
                      </Text>
                    </Pressable>
                  )}

                  <Pressable
                    onPress={() => setShowTranslation((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityLabel={translationToggleLabel}
                    accessibilityState={{ selected: showTranslation }}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.eyeBtn,
                      showTranslation && styles.eyeBtnActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    {showTranslation ? (
                      <EyeOff
                        size={17}
                        strokeWidth={2.2}
                        color={GAME9_INDIGO_DARK}
                      />
                    ) : (
                      <Eye
                        size={17}
                        strokeWidth={2.2}
                        color={colors.textMuted}
                      />
                    )}
                  </Pressable>
                </View>
              </View>

              {/* Row 4: Clean 2x2 Option Grid */}
              <View style={styles.optionsGrid}>
                {optionRows.map((row, rowIdx) => (
                  <View key={rowIdx} style={styles.optionsRow}>
                    {row.map((opt) => {
                      const isCorrectBtn =
                        solved && opt === currentQuestion.correctAnswer;
                      const isWrongBtn = wrongFlash?.opt === opt;
                      const isDimmed =
                        solved && opt !== currentQuestion.correctAnswer;
                      return (
                        <OptionButton
                          key={`${currentQuestion.id}-${opt}`}
                          label={opt}
                          isCorrect={isCorrectBtn}
                          isWrong={isWrongBtn}
                          wrongNonce={isWrongBtn ? wrongFlash.nonce : 0}
                          isDimmed={isDimmed}
                          disabled={solved || modalOpen}
                          reduceMotion={reduceMotion}
                          onPress={() => handleOptionPress(opt)}
                        />
                      );
                    })}
                  </View>
                ))}
              </View>
            </>
          ) : (
            <View style={styles.hydratingSpacer} />
          )}
        </>
      )}

      {/* Native Filter Picker Modal (Level or Topic) */}
      <Modal
        visible={pickerOpen !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(null)}
      >
        <View style={styles.pickerBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setPickerOpen(null)}
            accessibilityRole="button"
            accessibilityLabel={isTr ? 'Seçiciyi kapat' : 'Close picker'}
          />
          <View style={styles.pickerCard} accessibilityViewIsModal>
            <View style={styles.pickerHeader}>
              <Text style={styles.pickerTitle} maxFontSizeMultiplier={1.2}>
                {pickerOpen === 'level'
                  ? isTr
                    ? 'Seviye Seç'
                    : 'Select Level'
                  : isTr
                    ? 'Konu Seç'
                    : 'Select Topic'}
              </Text>
              <Pressable
                onPress={() => setPickerOpen(null)}
                accessibilityRole="button"
                accessibilityLabel={isTr ? 'Kapat' : 'Close'}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.pickerCloseBtn,
                  pressed && styles.pressed,
                ]}
              >
                <X size={18} color={colors.textDark} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.pickerList}
            >
              {pickerOpen === 'level'
                ? LEVEL_OPTIONS.map((lvl) => {
                    const active = lvl === levelFilter;
                    const label = getLevelLabel(lvl, isVerbOnlyTopic, isTr);
                    return (
                      <Pressable
                        key={lvl}
                        onPress={() => handleLevelSelect(lvl)}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.pickerOption,
                          active && styles.pickerOptionActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.pickerOptionText,
                            active && styles.pickerOptionTextActive,
                          ]}
                          maxFontSizeMultiplier={1.2}
                        >
                          {label}
                        </Text>
                        {active ? (
                          <Check size={17} strokeWidth={2.6} color={GAME9_INDIGO} />
                        ) : null}
                      </Pressable>
                    );
                  })
                : TOPIC_OPTIONS.map((topic) => {
                    const active = topic === topicFilter;
                    const label = getTopicLabel(topic, isTr);
                    return (
                      <Pressable
                        key={topic}
                        onPress={() => handleTopicSelect(topic)}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.pickerOption,
                          active && styles.pickerOptionActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.pickerOptionText,
                            active && styles.pickerOptionTextActive,
                          ]}
                          maxFontSizeMultiplier={1.2}
                        >
                          {label}
                        </Text>
                        {active ? (
                          <Check size={17} strokeWidth={2.6} color={GAME9_INDIGO} />
                        ) : null}
                      </Pressable>
                    );
                  })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Conditionally Mounted Existing Detail Modals (clean speech cleanup on close) */}
      {modalOpen && currentQuestion?.modal?.type === 'verb' ? (
        <ConjugationModal
          verb={currentQuestion.modal.verb}
          initialLevel={currentQuestion.modal.initialLevel}
          language={language}
          onClose={() => setModalOpen(false)}
        />
      ) : null}
      {modalOpen && currentQuestion?.modal?.type === 'preposition' ? (
        <PrepositionModal
          group={currentQuestion.modal.group}
          language={language}
          onClose={() => setModalOpen(false)}
        />
      ) : null}
      {modalOpen && currentQuestion?.modal?.type === 'adverb' ? (
        <AdverbModal
          word={currentQuestion.modal.word}
          language={language}
          onClose={() => setModalOpen(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.white,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
    borderRadius: radii.xxl,
    borderWidth: 3.5,
    borderColor: GAME9_INDIGO,
    padding: spacing.lg,
    ...shadows.lg,
  },
  pressed: {
    opacity: 0.78,
  },

  // ─── Row 1: Header Filters + Inline Score Badge ────────────────────────────
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.md,
    marginBottom: spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: GAME9_INDIGO_LIGHT,
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 36,
    paddingLeft: 12,
    paddingRight: 9,
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    flexShrink: 1,
  },
  filterPillLevel: {
    minWidth: 84,
  },
  filterPillTopic: {
    minWidth: 96,
  },
  filterPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textDark,
    textAlign: 'center',
    flexShrink: 1,
  },
  headerScoreSlot: {
    flexShrink: 0,
  },

  // ─── Row 2: 10-Segment Progress Bar ────────────────────────────────────────
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  progressTrack: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  progressSeg: {
    flex: 1,
    height: 8,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
  },
  progressSegDone: {
    backgroundColor: colors.green,
  },
  progressSegActive: {
    backgroundColor: GAME9_INDIGO,
  },
  progressCount: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#94a3b8',
    fontVariant: ['tabular-nums'],
  },

  // ─── Row 3: Boxless Question Stage ─────────────────────────────────────────
  questionStage: {
    position: 'relative',
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 10,
    paddingHorizontal: 4,
    marginBottom: 14,
    gap: 12,
  },
  bookBtn: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 38,
    height: 38,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
    ...shadows.sm,
  },
  bookBtnDisabled: {
    opacity: 0.45,
  },
  captionWrap: {
    minHeight: 26,
    paddingHorizontal: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  captionText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#94a3b8',
    textAlign: 'center',
  },
  sentenceWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 6,
    paddingHorizontal: 6,
  },
  sentenceWord: {
    fontSize: 21,
    fontWeight: '800',
    color: colors.textDark,
    lineHeight: 32,
    includeFontPadding: false,
  },
  blankUnit: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  blankLineBox: {
    width: 72,
    height: 32,
    justifyContent: 'flex-end',
    paddingBottom: 4,
  },
  blankUnderline: {
    width: '100%',
    height: 3,
    borderRadius: 2,
    backgroundColor: GAME9_INDIGO,
  },
  blankFilledPill: {
    height: 32,
    minWidth: 36,
    paddingHorizontal: 11,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#059669',
    backgroundColor: colors.green,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  blankFilledText: {
    fontSize: 21,
    fontWeight: '900',
    color: colors.white,
    lineHeight: 26,
    textAlign: 'center',
    includeFontPadding: false,
  },
  translationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 8,
  },
  translationPlaceholderBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  translationPlaceholderText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#94a3b8',
    letterSpacing: 4,
  },
  translationText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
    flexShrink: 1,
    lineHeight: 20,
  },
  eyeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  eyeBtnActive: {
    backgroundColor: GAME9_INDIGO_LIGHT,
    borderColor: GAME9_INDIGO,
  },

  // ─── Row 4: Clean 2x2 Option Buttons ───────────────────────────────────────
  optionsGrid: {
    gap: 10,
  },
  optionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  optCell: {
    flex: 1,
  },
  optBtn: {
    minHeight: touchTargets.min,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: radii.md,
    borderWidth: 2.5,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optBtnPressed: {
    backgroundColor: GAME9_INDIGO_SOFT,
    borderColor: GAME9_INDIGO,
    transform: [{ scale: 0.97 }],
  },
  optBtnCorrect: {
    backgroundColor: colors.green,
    borderColor: '#059669',
  },
  optBtnWrong: {
    backgroundColor: colors.red,
    borderColor: '#dc2626',
  },
  optBtnDimmed: {
    opacity: 0.52,
  },
  optText: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textDark,
    textAlign: 'center',
  },
  optTextLight: {
    color: colors.white,
  },
  hydratingSpacer: {
    minHeight: 260,
  },

  // ─── End-of-Round Summary ──────────────────────────────────────────────────
  resultsBox: {
    paddingTop: 10,
    paddingBottom: 4,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 14,
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  starIcon: {
    fontSize: 36,
    opacity: 0.22,
  },
  starIconLit: {
    opacity: 1,
  },
  resultsTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.navy,
    textAlign: 'center',
  },
  resultsSubtitle: {
    marginTop: -6,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  resultsStatsRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
  },
  statBox: {
    flex: 1,
    borderRadius: radii.md,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 4,
    borderWidth: 2,
  },
  statBoxPoints: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
  },
  statBoxAccuracy: {
    backgroundColor: '#ecfdf5',
    borderColor: colors.greenLight,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  statValue: {
    fontSize: 20,
    fontWeight: '900',
    color: colors.navy,
  },
  restartBtn: {
    width: '100%',
    minHeight: touchTargets.min,
    borderRadius: radii.md,
    backgroundColor: GAME9_INDIGO,
    borderBottomWidth: 4,
    borderBottomColor: GAME9_INDIGO_DARK,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  restartBtnPressed: {
    backgroundColor: '#4338ca',
    transform: [{ translateY: 1 }],
  },
  restartBtnText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '800',
  },

  // ─── Filter Picker Modal ───────────────────────────────────────────────────
  pickerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  pickerCard: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '72%',
    backgroundColor: colors.white,
    borderRadius: radii.xl,
    padding: spacing.lg,
    borderWidth: 2.5,
    borderColor: GAME9_INDIGO_LIGHT,
    ...shadows.lg,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  pickerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.navy,
  },
  pickerCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerList: {
    gap: 8,
  },
  pickerOption: {
    minHeight: 48,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerOptionActive: {
    backgroundColor: GAME9_INDIGO_SOFT,
    borderColor: GAME9_INDIGO,
  },
  pickerOptionText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textDark,
  },
  pickerOptionTextActive: {
    color: GAME9_INDIGO_DARK,
    fontWeight: '800',
  },
});
