import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Download,
  Edit3,
  FileUp,
  Play,
  RefreshCw,
  Scale,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { DeckEditor, type EditorFilter } from './components/DeckEditor';
import { QuizView } from './components/QuizView';
import { parsePdfToQuestions } from './lib/pdfParser';
import { deleteDeck, exportDeckAsJson, loadAllDecks, saveDeck } from './lib/storage';
import { parsePlainTextToQuestions } from './lib/textParser';
import type { Deck, Question, QuestionFilter, QuizMode } from './types';

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export default function App() {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [loadingDecks, setLoadingDecks] = useState(true);
  const [parsingStatus, setParsingStatus] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Active view state
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);
  const [view, setView] = useState<'home' | 'quiz' | 'edit'>('home');
  const [editorFilter, setEditorFilter] = useState<EditorFilter>('all');

  // Quiz configuration
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([]);
  const [quizMode, setQuizMode] = useState<QuizMode>('practice');
  const [quizSessionId, setQuizSessionId] = useState(0);
  const [shuffleQ, setShuffleQ] = useState(true);
  const [shuffleOpts, setShuffleOpts] = useState(false);
  const [hideKnown, setHideKnown] = useState<boolean>(() => {
    const saved = localStorage.getItem('jogquiz-hide-known');
    return saved === null ? true : saved === 'true';
  });
  const [filterByDeck, setFilterByDeck] = useState<Record<string, QuestionFilter>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const decksRef = useRef<Deck[]>(decks);
  decksRef.current = decks;
  const lastSyncRef = useRef<number>(0);
  const [syncing, setSyncing] = useState(false);

  const handleToggleHideKnown = (checked: boolean) => {
    setHideKnown(checked);
    localStorage.setItem('jogquiz-hide-known', String(checked));
  };

  const syncBuiltInDecks = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastSyncRef.current < 30_000) return;
    lastSyncRef.current = now;
    if (force) setSyncing(true);

    try {
      let loaded = await loadAllDecks();
      let serverVersions: Record<string, number> = { gezuka: 9, pnpOsszes: 14, ujPnp2025: 1, vizsga2025: 1 };
      try {
        const vRes = await fetch(`./version.json?t=${now}`, { cache: 'no-store' });
        if (vRes.ok) {
          serverVersions = (await vRes.json()) as Record<string, number>;
        }
      } catch {
        // Offline
      }

      const builtInDecks = [
        {
          id: 'vizsga-2025-12-19',
          file: './vizsga-2025.json',
          verKey: 'jogquiz-ver-vizsga-2025',
          serverVer: serverVersions.vizsga2025 ?? 1,
        },
        {
          id: 'uj-pnp-2025',
          file: './uj-pnp-2025.json',
          verKey: 'jogquiz-ver-uj-pnp-2025',
          serverVer: serverVersions.ujPnp2025 ?? 1,
        },
        {
          id: 'gezuka-2025',
          file: './gezuka.json',
          verKey: 'jogquiz-ver-gezuka',
          serverVer: serverVersions.gezuka ?? 9,
        },
        {
          id: 'pnp-osszes-2025',
          file: './pnp-osszes.json',
          verKey: 'jogquiz-ver-pnp-osszes',
          serverVer: serverVersions.pnpOsszes ?? 14,
        },
      ];

      let changed = false;
      for (const item of builtInDecks) {
        const localVer = Number(localStorage.getItem(item.verKey) || '0');
        const existingDeck = loaded.find((d) => d.id === item.id);
        if (force || localVer < item.serverVer || !existingDeck) {
          try {
            const res = await fetch(`${item.file}?t=${now}`, { cache: 'no-store' });
            if (res.ok) {
              const incoming = (await res.json()) as Deck;
              // Preserve existing per-question stats by matching normalized prompt
              const statsByPrompt = new Map(
                (existingDeck?.questions ?? []).map((q) => [q.prompt.trim().toLowerCase(), q.stats])
              );
              const mergedQuestions = incoming.questions.map((q) => ({
                ...q,
                stats: statsByPrompt.get(q.prompt.trim().toLowerCase()) ?? q.stats,
              }));
              await saveDeck({ ...incoming, questions: mergedQuestions, updatedAt: Date.now() });
              localStorage.setItem(item.verKey, String(item.serverVer));
              changed = true;
            }
          } catch {
            // Ignore offline errors
          }
        }
      }

      if (changed || loaded.length === 0) {
        loaded = await loadAllDecks();
      }
      setDecks(loaded);
    } finally {
      setLoadingDecks(false);
      if (force) setSyncing(false);
    }
  };

  useEffect(() => {
    void syncBuiltInDecks(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncBuiltInDecks(false);
      }
    };
    const onFocus = () => void syncBuiltInDecks(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const activeDeck = decks.find((d) => d.id === activeDeckId) ?? null;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);

    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      try {
        if (lower.endsWith('.json')) {
          const text = await file.text();
          const parsed = JSON.parse(text) as Deck | Deck[];
          const list = Array.isArray(parsed) ? parsed : [parsed];
          for (const d of list) {
            if (!d.questions || !Array.isArray(d.questions)) {
              throw new Error('Érvénytelen JSON kérdésbank formátum.');
            }
            const normalized: Deck = {
              ...d,
              id: d.id || `deck-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              updatedAt: Date.now(),
            };
            await saveDeck(normalized);
          }
        } else if (lower.endsWith('.pdf')) {
          setParsingStatus(`PDF feldolgozása: ${file.name}...`);
          const questions = await parsePdfToQuestions(file, ({ currentPage, totalPages }) => {
            setParsingStatus(`Feldolgozás: ${currentPage} / ${totalPages}. oldal...`);
          });
          if (questions.length === 0) {
            throw new Error(
              'Nem sikerült kérdéseket felismerni ebben a PDF-ben. Ellenőrizd, hogy szöveges PDF-ről van-e szó (nem szkennelt kép).'
            );
          }
          const newDeck: Deck = {
            id: `deck-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title: file.name.replace(/\.pdf$/i, ''),
            sourceFileName: file.name,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            questions,
          };
          await saveDeck(newDeck);
        } else if (lower.endsWith('.txt') || lower.endsWith('.md')) {
          setParsingStatus(`Dokumentum feldolgozása: ${file.name}...`);
          const text = await file.text();
          const questions = parsePlainTextToQuestions(text);
          if (questions.length === 0) {
            throw new Error('Nem sikerült kérdéseket felismerni a szövegfájlban.');
          }
          const newDeck: Deck = {
            id: `deck-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title: file.name.replace(/\.(txt|md)$/i, ''),
            sourceFileName: file.name,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            questions,
          };
          await saveDeck(newDeck);
        } else {
          throw new Error('Támogatott formátumok: .pdf, .txt, .md, .json');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Ismeretlen hiba a fájl betöltésekor.');
      } finally {
        setParsingStatus(null);
      }
    }

    const updated = await loadAllDecks();
    setDecks(updated);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const getFilteredQuestions = (deck: Deck, filter: QuestionFilter, excludeKnown = hideKnown): Question[] => {
    if (filter === 'known') {
      return deck.questions.filter((q) => q.stats.known === true);
    }
    if (filter === 'unknown') {
      return deck.questions.filter((q) => !q.stats.known);
    }

    let list: Question[];
    switch (filter) {
      case 'wrong':
        list = deck.questions.filter((q) => q.stats.lastCorrect === false);
        break;
      case 'unanswered':
        list = deck.questions.filter((q) => q.stats.attempts === 0);
        break;
      case 'uncertain':
        list = deck.questions.filter((q) => q.options.some((o) => o.certainty === 'uncertain'));
        break;
      case 'law':
        list = deck.questions.filter((q) => q.options.some((o) => o.certainty === 'law'));
        break;
      case 'unmarked':
        list = deck.questions.filter((q) => q.options.length > 0 && !q.options.some((o) => o.isCorrect));
        break;
      case 'uncertain_or_unmarked':
        list = deck.questions.filter(
          (q) =>
            q.options.some((o) => o.certainty === 'uncertain') ||
            (q.options.length > 0 && !q.options.some((o) => o.isCorrect))
        );
        break;
      default:
        list = deck.questions;
    }

    return excludeKnown ? list.filter((q) => !q.stats.known) : list;
  };

  const startQuiz = (deck: Deck, mode: QuizMode, customSubset?: Question[]) => {
    const filter = filterByDeck[deck.id] ?? 'all';
    const base = customSubset ?? getFilteredQuestions(deck, filter);
    const prepared = shuffleQ ? shuffleArray(base) : [...base];
    setActiveDeckId(deck.id);
    setQuizMode(mode);
    setQuizQuestions(prepared);
    setQuizSessionId((id) => id + 1);
    setView('quiz');
  };

  const updateActiveDeck = async (
    updater: (deck: Deck) => Deck,
    syncQuizQuestions = false
  ) => {
    if (!activeDeckId) return;
    const currentDeck = decksRef.current.find((d) => d.id === activeDeckId);
    if (!currentDeck) return;
    const updatedDeck = updater(currentDeck);
    const nextDecks = decksRef.current.map((d) => (d.id === updatedDeck.id ? updatedDeck : d));
    decksRef.current = nextDecks;
    setDecks(nextDecks);
    if (syncQuizQuestions) {
      setQuizQuestions((prev) =>
        prev.map((q) => updatedDeck.questions.find((uq) => uq.id === q.id) ?? q)
      );
    }
    await saveDeck(updatedDeck);
  };

  const handleRecordAnswer = async (questionId: string, isCorrect: boolean) => {
    await updateActiveDeck((deck) => ({
      ...deck,
      updatedAt: Date.now(),
      questions: deck.questions.map((q) =>
        q.id === questionId
          ? {
              ...q,
              stats: {
                ...q.stats,
                attempts: q.stats.attempts + 1,
                correct: q.stats.correct + (isCorrect ? 1 : 0),
                lastAnsweredAt: Date.now(),
                lastCorrect: isCorrect,
              },
            }
          : q
      ),
    }));
  };

  const handleToggleKnown = async (questionId: string) => {
    await updateActiveDeck(
      (deck) => ({
        ...deck,
        updatedAt: Date.now(),
        questions: deck.questions.map((q) =>
          q.id === questionId
            ? {
                ...q,
                stats: {
                  ...q.stats,
                  known: !q.stats.known,
                },
              }
            : q
        ),
      }),
      true
    );
  };

  const handleToggleOptionCorrect = async (questionId: string, optionId: string) => {
    await updateActiveDeck(
      (deck) => ({
        ...deck,
        updatedAt: Date.now(),
        questions: deck.questions.map((q) => {
          if (q.id !== questionId) return q;
          return {
            ...q,
            options: q.options.map((o) => {
              if (o.id !== optionId) return o;
              const nextCorrect = !o.isCorrect;
              return {
                ...o,
                isCorrect: nextCorrect,
                certainty: nextCorrect ? 'confirmed' : 'unmarked',
              };
            }),
          };
        }),
      }),
      true
    );
  };

  const handleDeleteDeck = async (deckId: string) => {
    await deleteDeck(deckId);
    setDecks((prev) => prev.filter((d) => d.id !== deckId));
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">
            <Scale size={20} />
          </div>
          <span>JogQuiz</span>
        </div>
        {view === 'home' && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void syncBuiltInDecks(true)}
              disabled={syncing}
              title="Kérdésbankok frissítése"
            >
              <RefreshCw size={16} />
              {syncing ? 'Frissítés...' : 'Frissítés'}
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => fileInputRef.current?.click()}>
              <FileUp size={16} />
              Anyag betöltése
            </button>
          </div>
        )}
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md,.json,application/pdf"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => handleFiles(e.target.files)}
      />

      {view === 'quiz' && activeDeck && (
        <QuizView
          key={quizSessionId}
          deckTitle={activeDeck.title}
          questions={quizQuestions}
          mode={quizMode}
          shuffleOptions={shuffleOpts}
          onRecordAnswer={handleRecordAnswer}
          onToggleOptionCorrect={handleToggleOptionCorrect}
          onToggleKnown={handleToggleKnown}
          onExit={() => setView('home')}
          onRetryWrong={(wrong) =>
            startQuiz(
              activeDeck,
              quizMode,
              wrong.map((w) => activeDeck.questions.find((q) => q.id === w.id) ?? w)
            )
          }
        />
      )}

      {view === 'edit' && activeDeck && (
        <DeckEditor
          deck={activeDeck}
          initialFilter={editorFilter}
          onToggleOptionCorrect={handleToggleOptionCorrect}
          onToggleKnown={handleToggleKnown}
          onBack={() => setView('home')}
        />
      )}

      {view === 'home' && (
        <>
          <div
            className={`upload-zone ${isDragging ? 'dragging' : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
          >
            <FileUp size={28} color="var(--primary)" style={{ marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>
              Kérdésbank betöltése (PDF, TXT, MD, JSON)
            </div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem', marginTop: 4 }}>
              A rendszer kizárólag a dokumentumban szereplő kérdéseket és válaszokat kérdezi vissza.
              Automatikusan felismeri a zöld és sárga kiemeléseket is.
            </div>
            {parsingStatus && (
              <div style={{ marginTop: 12, fontWeight: 700, color: 'var(--accent)' }}>{parsingStatus}</div>
            )}
          </div>

          {errorMsg && (
            <div
              className="card"
              style={{
                background: 'var(--red-bg)',
                borderColor: 'var(--red-border)',
                color: 'var(--red)',
                fontWeight: 600,
              }}
            >
              {errorMsg}
            </div>
          )}

          <div className="card" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={shuffleQ}
                onChange={(e) => setShuffleQ(e.target.checked)}
              />
              <Shuffle size={15} />
              Kérdések keverése
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={shuffleOpts}
                onChange={(e) => setShuffleOpts(e.target.checked)}
              />
              Válaszlehetőségek keverése
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={hideKnown}
                onChange={(e) => handleToggleHideKnown(e.target.checked)}
              />
              <CheckSquare size={15} color="var(--green)" />
              Már tudottak kihagyása
            </label>
          </div>

          {loadingDecks ? (
            <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              Kérdésbankok betöltése...
            </div>
          ) : decks.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 28 }}>
              <BookOpen size={28} style={{ marginBottom: 8, opacity: 0.6 }} />
              <div style={{ fontWeight: 600 }}>Még nincs betöltött kérdésbank.</div>
              <div style={{ fontSize: '0.88rem', marginTop: 4 }}>
                Tölts fel egy PDF-et vagy szövegfájlt a fenti gombra koppintva!
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {decks.map((deck) => {
                const total = deck.questions.length;
                const answered = deck.questions.filter((q) => q.stats.attempts > 0).length;
                const knownCount = deck.questions.filter((q) => q.stats.known === true).length;
                const wrong = getFilteredQuestions(deck, 'wrong').length;
                const uncertain = deck.questions.filter((q) =>
                  q.options.some((o) => o.certainty === 'uncertain')
                ).length;
                const lawCount = deck.questions.filter((q) =>
                  q.options.some((o) => o.certainty === 'law')
                ).length;
                const unmarked = deck.questions.filter(
                  (q) => q.options.length > 0 && !q.options.some((o) => o.isCorrect)
                ).length;
                const masteredCount = deck.questions.filter(
                  (q) => q.stats.known === true || q.stats.lastCorrect === true
                ).length;
                const masteryPct = total > 0 ? Math.round((masteredCount / total) * 100) : 0;
                const currentFilter = filterByDeck[deck.id] ?? 'all';
                const filteredCount = getFilteredQuestions(deck, currentFilter).length;

                return (
                  <div key={deck.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '1.08rem' }}>{deck.title}</h3>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.84rem', marginTop: 2 }}>
                          {total} kérdés • {answered} megválaszolva • {knownCount} már tudom • {masteryPct}% elsajátítva
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => exportDeckAsJson(deck)}
                          title="Exportálás JSON-ként"
                        >
                          <Download size={15} />
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteDeck(deck.id)}
                          title="Pakli törlése"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${masteryPct}%` }} />
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill pill-green">{total - unmarked - uncertain - lawCount} biztos</span>
                      {uncertain > 0 && (
                        <button
                          className="pill pill-yellow"
                          onClick={() => {
                            const subset = getFilteredQuestions(deck, 'uncertain');
                            startQuiz(
                              deck,
                              'practice',
                              subset.length > 0 ? subset : getFilteredQuestions(deck, 'uncertain', false)
                            );
                          }}
                          title="Csak a bizonytalan (sárga) kérdések gyakorlása"
                        >
                          {uncertain} bizonytalan (sárga) →
                        </button>
                      )}
                      {lawCount > 0 && (
                        <button
                          className="pill pill-blue"
                          onClick={() => {
                            const subset = getFilteredQuestions(deck, 'law');
                            startQuiz(
                              deck,
                              'practice',
                              subset.length > 0 ? subset : getFilteredQuestions(deck, 'law', false)
                            );
                          }}
                          title="Csak a jogszabály alapján jelölt (kék) kérdések gyakorlása"
                        >
                          {lawCount} kék (jogszabály) →
                        </button>
                      )}
                      {unmarked > 0 && (
                        <button
                          className="pill pill-red"
                          onClick={() => {
                            setActiveDeckId(deck.id);
                            setEditorFilter('unmarked');
                            setView('edit');
                          }}
                          title="Jelöletlen kérdések megnyitása szerkesztésre"
                        >
                          {unmarked} jelöletlen →
                        </button>
                      )}
                      {wrong > 0 && (
                        <button
                          className="pill pill-red"
                          onClick={() => startQuiz(deck, 'practice', getFilteredQuestions(deck, 'wrong'))}
                          title="Csak a hibázott kérdések gyakorlása"
                        >
                          {wrong} hibázott →
                        </button>
                      )}
                      {knownCount > 0 && (
                        <button
                          className="pill pill-green"
                          onClick={() => startQuiz(deck, 'practice', getFilteredQuestions(deck, 'known'))}
                          title="Már tudom jelölésű kérdések átismétlése"
                        >
                          ✓ {knownCount} már tudom →
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <select
                        value={currentFilter}
                        onChange={(e) =>
                          setFilterByDeck((prev) => ({
                            ...prev,
                            [deck.id]: e.target.value as QuestionFilter,
                          }))
                        }
                        style={{
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                          fontSize: '0.9rem',
                          fontWeight: 600,
                          flex: '1 1 180px',
                        }}
                      >
                        <option value="all">
                          {hideKnown && knownCount > 0 ? 'Összes (tudottak nélkül)' : 'Összes kérdés'} (
                          {getFilteredQuestions(deck, 'all').length})
                        </option>
                        <option value="unknown">Még nem tudom ({total - knownCount})</option>
                        <option value="known">Már tudom ({knownCount})</option>
                        <option value="wrong">Csak a hibázottak ({wrong})</option>
                        <option value="unanswered">
                          Még nem látott ({getFilteredQuestions(deck, 'unanswered').length})
                        </option>
                        <option value="uncertain">
                          Sárga / bizonytalan ({getFilteredQuestions(deck, 'uncertain').length})
                        </option>
                        <option value="law">
                          Kék / jogszabály ({getFilteredQuestions(deck, 'law').length})
                        </option>
                        <option value="unmarked">
                          Jelöletlen válaszúak ({getFilteredQuestions(deck, 'unmarked').length})
                        </option>
                        <option value="uncertain_or_unmarked">
                          Bizonytalan + jelöletlen ({getFilteredQuestions(deck, 'uncertain_or_unmarked').length})
                        </option>
                      </select>

                      <button
                        className="btn btn-primary"
                        disabled={filteredCount === 0}
                        onClick={() => startQuiz(deck, 'practice')}
                      >
                        <Play size={16} />
                        Gyakorlás ({filteredCount})
                      </button>

                      <button
                        className="btn btn-secondary"
                        disabled={filteredCount === 0}
                        onClick={() => startQuiz(deck, 'exam')}
                      >
                        Vizsga
                      </button>

                      <button
                        className="btn btn-secondary"
                        onClick={() => {
                          setActiveDeckId(deck.id);
                          setEditorFilter('all');
                          setView('edit');
                        }}
                      >
                        <Edit3 size={16} />
                        Szerkesztés
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
