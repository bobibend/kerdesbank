import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  Eye,
  HelpCircle,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import type { Question, QuizMode } from '../types';

interface QuizViewProps {
  deckTitle: string;
  questions: Question[];
  mode: QuizMode;
  shuffleOptions: boolean;
  onRecordAnswer: (questionId: string, isCorrect: boolean) => void;
  onToggleOptionCorrect: (questionId: string, optionId: string) => void;
  onToggleKnown: (questionId: string) => void;
  onExit: () => void;
  onRetryWrong: (wrongQuestions: Question[]) => void;
}

interface SessionResult {
  question: Question;
  selectedOptionId: string | null;
  isCorrect: boolean;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function QuizView({
  deckTitle,
  questions,
  mode,
  shuffleOptions,
  onRecordAnswer,
  onToggleOptionCorrect,
  onToggleKnown,
  onExit,
  onRetryWrong,
}: QuizViewProps) {
  const [index, setIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [results, setResults] = useState<SessionResult[]>([]);
  const [finished, setFinished] = useState(false);

  const currentQuestion = questions[index];

  const displayedOptions = useMemo(() => {
    if (!currentQuestion) return [];
    return shuffleOptions ? shuffleArray(currentQuestion.options) : currentQuestion.options;
  }, [currentQuestion?.id, shuffleOptions]);

  const hasMarkedCorrect = currentQuestion?.options.some((o) => o.isCorrect) ?? false;
  const hasUncertain = currentQuestion?.options.some((o) => o.certainty === 'uncertain') ?? false;
  const hasLaw = currentQuestion?.options.some((o) => o.certainty === 'law') ?? false;

  const handleSelectOption = (optionId: string) => {
    if (!currentQuestion) return;
    if (editMode) {
      onToggleOptionCorrect(currentQuestion.id, optionId);
      return;
    }

    if (mode === 'practice' && revealed) return;

    setSelectedOptionId(optionId);
    if (mode === 'practice') {
      setRevealed(true);
      const chosen = currentQuestion.options.find((o) => o.id === optionId);
      const isCorrect = Boolean(chosen?.isCorrect);
      if (hasMarkedCorrect) {
        onRecordAnswer(currentQuestion.id, isCorrect);
      }
      setResults((prev) => {
        const filtered = prev.filter((r) => r.question.id !== currentQuestion.id);
        return [...filtered, { question: currentQuestion, selectedOptionId: optionId, isCorrect }];
      });
    }
  };

  const handleNext = () => {
    if (!currentQuestion) return;

    if (mode === 'exam' && currentQuestion.options.length > 0 && selectedOptionId) {
      const chosen = currentQuestion.options.find((o) => o.id === selectedOptionId);
      const isCorrect = Boolean(chosen?.isCorrect);
      if (hasMarkedCorrect) {
        onRecordAnswer(currentQuestion.id, isCorrect);
      }
      setResults((prev) => [
        ...prev.filter((r) => r.question.id !== currentQuestion.id),
        { question: currentQuestion, selectedOptionId, isCorrect },
      ]);
    }

    if (index + 1 >= questions.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      setSelectedOptionId(null);
      setRevealed(false);
      setEditMode(false);
    }
  };

  const handleFlashcardGrade = (isCorrect: boolean) => {
    if (!currentQuestion) return;
    onRecordAnswer(currentQuestion.id, isCorrect);
    setResults((prev) => [
      ...prev.filter((r) => r.question.id !== currentQuestion.id),
      { question: currentQuestion, selectedOptionId: null, isCorrect },
    ]);
    if (index + 1 >= questions.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      setSelectedOptionId(null);
      setRevealed(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (finished || !currentQuestion) return;
      const canAdvance =
        currentQuestion.options.length > 0 &&
        !editMode &&
        (Boolean(currentQuestion.stats.known) ||
          (mode === 'practice' ? revealed : Boolean(selectedOptionId)));
      if (e.key === 'Enter' && canAdvance) {
        e.preventDefault();
        handleNext();
      }
      const keyIdx = ['1', '2', '3', '4', '5'].indexOf(e.key);
      if (keyIdx !== -1 && displayedOptions[keyIdx]) {
        handleSelectOption(displayedOptions[keyIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!currentQuestion && !finished) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 32 }}>
        <p>Nincs a szűrőnek megfelelő kérdés ebben a pakliban.</p>
        <button className="btn btn-primary" onClick={onExit}>
          Vissza
        </button>
      </div>
    );
  }

  if (finished) {
    const gradable = results.filter(
      (r) => r.question.options.length === 0 || r.question.options.some((o) => o.isCorrect)
    );
    const correctCount = gradable.filter((r) => r.isCorrect).length;
    const totalGradable = gradable.length;
    const pct = totalGradable > 0 ? Math.round((correctCount / totalGradable) * 100) : 0;
    const wrongQuestions = gradable.filter((r) => !r.isCorrect).map((r) => r.question);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card" style={{ textAlign: 'center', padding: 28 }}>
          <h2 style={{ margin: '0 0 8px' }}>Kör befejezve</h2>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 18px' }}>{deckTitle}</p>
          <div style={{ fontSize: '2.5rem', fontWeight: 800, color: pct >= 70 ? 'var(--green)' : 'var(--primary)' }}>
            {pct}%
          </div>
          <p style={{ margin: '6px 0 20px', fontWeight: 600 }}>
            {correctCount} / {totalGradable} helyes válasz
          </p>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            {wrongQuestions.length > 0 && (
              <button className="btn btn-primary" onClick={() => onRetryWrong(wrongQuestions)}>
                <RotateCcw size={18} />
                Hibásak újrapróbálása ({wrongQuestions.length})
              </button>
            )}
            <button className="btn btn-secondary" onClick={onExit}>
              <ArrowLeft size={18} />
              Vissza a főoldalra
            </button>
          </div>
        </div>

        {wrongQuestions.length > 0 && (
          <div className="card">
            <h3 style={{ margin: '0 0 12px', fontSize: '1rem' }}>Elrontott kérdések</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {wrongQuestions.map((q) => {
                const rightOpts = q.options.filter((o) => o.isCorrect);
                return (
                  <div
                    key={q.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--surface-muted)',
                      fontSize: '0.92rem',
                    }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>{q.prompt}</div>
                    {rightOpts.length > 0 ? (
                      <div style={{ color: 'var(--green)', fontWeight: 600 }}>
                        Helyes: {rightOpts.map((o) => `${o.label}) ${o.text}`).join(' | ')}
                      </div>
                    ) : q.answerText ? (
                      <div style={{ color: 'var(--green)', fontWeight: 600 }}>Válasz: {q.answerText}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  const progressPct = Math.round(((index + 1) / questions.length) * 100);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button className="btn btn-secondary btn-sm" onClick={onExit}>
          <ArrowLeft size={16} />
          Kilépés
        </button>
        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-muted)' }}>
          {index + 1} / {questions.length}
        </div>
        <button
          className={`btn btn-sm ${editMode ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setEditMode((v) => !v)}
          title="Helyes válasz kijelölése vagy javítása"
        >
          {editMode ? 'Szerkesztés kész' : 'Válasz javítása'}
        </button>
      </div>

      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {currentQuestion.section && <span className="pill pill-muted">{currentQuestion.section}</span>}
          {currentQuestion.pageNumber && (
            <span className="pill pill-muted">{currentQuestion.pageNumber}. oldal</span>
          )}
          {hasUncertain && (
            <span className="pill pill-yellow">
              <AlertTriangle size={13} />
              Sárgával jelölt (bizonytalan)
            </span>
          )}
          {hasLaw && (
            <span className="pill pill-blue">
              Jogszabály alapján jelölt (kék)
            </span>
          )}
          {currentQuestion.options.length > 0 && !hasMarkedCorrect && (
            <span className="pill pill-red">
              <HelpCircle size={13} />
              Nincs megjelölt helyes válasz
            </span>
          )}
        </div>

        {editMode && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: '#eff6ff',
              color: '#1e40af',
              fontSize: '0.88rem',
              fontWeight: 600,
            }}
          >
            Szerkesztő mód: koppints arra a válaszra, amelyik a helyes!
          </div>
        )}

        <div style={{ fontSize: '1.08rem', fontWeight: 600, lineHeight: 1.45 }}>{currentQuestion.prompt}</div>

        {currentQuestion.options.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {displayedOptions.map((opt, idx) => {
              const isSelected = selectedOptionId === opt.id;
              let stateClass = '';
              if (editMode) {
                if (opt.isCorrect) {
                  stateClass =
                    opt.certainty === 'uncertain'
                      ? 'uncertain-correct'
                      : opt.certainty === 'law'
                      ? 'law-correct'
                      : 'correct';
                }
              } else if (mode === 'practice' && revealed) {
                if (opt.isCorrect) {
                  stateClass =
                    opt.certainty === 'uncertain'
                      ? 'uncertain-correct'
                      : opt.certainty === 'law'
                      ? 'law-correct'
                      : 'correct';
                } else if (isSelected && hasMarkedCorrect) {
                  stateClass = 'wrong';
                }
              } else if (isSelected) {
                stateClass = 'selected';
              }

              const displayLetter = shuffleOptions ? String.fromCharCode(97 + idx) : opt.label;

              return (
                <button
                  key={opt.id}
                  className={`option-btn ${stateClass}`}
                  onClick={() => handleSelectOption(opt.id)}
                  disabled={!editMode && mode === 'practice' && revealed}
                >
                  <span className="option-letter">{displayLetter}</span>
                  <span style={{ flex: 1 }}>{opt.text}</span>
                  {(editMode || (mode === 'practice' && revealed)) && opt.isCorrect && (
                    <CheckCircle2
                      size={20}
                      color={
                        opt.certainty === 'uncertain'
                          ? 'var(--yellow)'
                          : opt.certainty === 'law'
                          ? 'var(--blue)'
                          : 'var(--green)'
                      }
                      style={{ flexShrink: 0, marginTop: 2 }}
                    />
                  )}
                  {!editMode && mode === 'practice' && revealed && isSelected && !opt.isCorrect && hasMarkedCorrect && (
                    <XCircle size={20} color="var(--red)" style={{ flexShrink: 0, marginTop: 2 }} />
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {!revealed ? (
              <button className="btn btn-secondary" onClick={() => setRevealed(true)}>
                <Eye size={18} />
                Válasz mutatása
              </button>
            ) : (
              <>
                <div
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--green-bg)',
                    border: '1px solid var(--green-border)',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {currentQuestion.answerText || 'Nincs megadott válaszszöveg.'}
                </div>
                <div className="grid-2">
                  <button className="btn btn-danger" onClick={() => handleFlashcardGrade(false)}>
                    <XCircle size={18} />
                    Nem tudtam
                  </button>
                  <button className="btn btn-primary" onClick={() => handleFlashcardGrade(true)}>
                    <CheckCircle2 size={18} />
                    Tudtam
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {mode === 'practice' && revealed && currentQuestion.note && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--blue-bg)',
              color: 'var(--blue)',
              fontSize: '0.88rem',
              fontWeight: 600,
            }}
          >
            Jogszabály / megjegyzés: {currentQuestion.note}
          </div>
        )}

        {!editMode && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              marginTop: 4,
            }}
          >
            <button
              type="button"
              className={`btn btn-known ${currentQuestion.stats.known ? 'active' : ''}`}
              onClick={() => onToggleKnown(currentQuestion.id)}
              aria-pressed={Boolean(currentQuestion.stats.known)}
              title="Jelöld be, ha ezt a kérdést már biztosan tudod"
            >
              {currentQuestion.stats.known ? <CheckSquare size={18} /> : <Square size={18} />}
              Már tudom
            </button>

            {(currentQuestion.options.length > 0 || currentQuestion.stats.known) && (
              <button
                className="btn btn-primary"
                disabled={
                  !currentQuestion.stats.known &&
                  (mode === 'practice' ? !revealed : !selectedOptionId)
                }
                onClick={handleNext}
              >
                {index + 1 >= questions.length ? 'Eredmény megtekintése' : 'Következő kérdés'}
                <ArrowRight size={18} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
