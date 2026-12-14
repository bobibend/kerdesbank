import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Search, AlertTriangle, HelpCircle } from 'lucide-react';
import type { Deck } from '../types';

interface DeckEditorProps {
  deck: Deck;
  initialFilter?: 'all' | 'unmarked' | 'uncertain' | 'law';
  onToggleOptionCorrect: (questionId: string, optionId: string) => void;
  onBack: () => void;
}

export function DeckEditor({ deck, initialFilter = 'all', onToggleOptionCorrect, onBack }: DeckEditorProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'unmarked' | 'uncertain' | 'law'>(initialFilter);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deck.questions.filter((item) => {
      if (filter === 'unmarked' && item.options.some((o) => o.isCorrect)) return false;
      if (filter === 'uncertain' && !item.options.some((o) => o.certainty === 'uncertain')) return false;
      if (filter === 'law' && !item.options.some((o) => o.certainty === 'law')) return false;
      if (!q) return true;
      return (
        item.prompt.toLowerCase().includes(q) ||
        item.options.some((o) => o.text.toLowerCase().includes(q)) ||
        (item.section?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [deck.questions, search, filter]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button className="btn btn-secondary btn-sm" onClick={onBack}>
          <ArrowLeft size={16} />
          Vissza
        </button>
        <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{deck.title}</div>
        <span className="pill pill-muted">{filtered.length} kérdés</span>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ position: 'relative' }}>
          <Search
            size={18}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Keresés a kérdések és válaszok között..."
            style={{
              width: '100%',
              padding: '10px 12px 10px 38px',
              borderRadius: 10,
              border: '1px solid var(--border)',
              fontSize: '0.95rem',
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilter('all')}
          >
            Összes ({deck.questions.length})
          </button>
          <button
            className={`btn btn-sm ${filter === 'uncertain' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilter('uncertain')}
          >
            Sárga / bizonytalan (
            {deck.questions.filter((q) => q.options.some((o) => o.certainty === 'uncertain')).length})
          </button>
          <button
            className={`btn btn-sm ${filter === 'law' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilter('law')}
          >
            Kék / jogszabály ({deck.questions.filter((q) => q.options.some((o) => o.certainty === 'law')).length})
          </button>
          <button
            className={`btn btn-sm ${filter === 'unmarked' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilter('unmarked')}
          >
            Jelöletlen (
            {deck.questions.filter((q) => q.options.length > 0 && !q.options.some((o) => o.isCorrect)).length})
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {filtered.slice(0, 100).map((q, idx) => {
          const hasCorrect = q.options.some((o) => o.isCorrect);
          const hasUncertain = q.options.some((o) => o.certainty === 'uncertain');
          const hasLaw = q.options.some((o) => o.certainty === 'law');
          return (
            <div key={q.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="pill pill-muted">#{idx + 1}</span>
                {q.pageNumber && <span className="pill pill-muted">{q.pageNumber}. oldal</span>}
                {hasUncertain && (
                  <span className="pill pill-yellow">
                    <AlertTriangle size={12} /> Bizonytalan
                  </span>
                )}
                {hasLaw && <span className="pill pill-blue">Kék (jogszabály)</span>}
                {q.options.length > 0 && !hasCorrect && (
                  <span className="pill pill-red">
                    <HelpCircle size={12} /> Jelöletlen
                  </span>
                )}
              </div>
              <div style={{ fontWeight: 600 }}>{q.prompt}</div>
              {q.options.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {q.options.map((opt) => (
                    <button
                      key={opt.id}
                      className={`option-btn ${
                        opt.isCorrect
                          ? opt.certainty === 'uncertain'
                            ? 'uncertain-correct'
                            : opt.certainty === 'law'
                            ? 'law-correct'
                            : 'correct'
                          : ''
                      }`}
                      style={{ padding: '10px 12px', fontSize: '0.9rem' }}
                      onClick={() => onToggleOptionCorrect(q.id, opt.id)}
                    >
                      <span className="option-letter">{opt.label}</span>
                      <span style={{ flex: 1 }}>{opt.text}</span>
                      {opt.isCorrect && (
                        <CheckCircle2
                          size={18}
                          color={
                            opt.certainty === 'uncertain'
                              ? 'var(--yellow)'
                              : opt.certainty === 'law'
                              ? 'var(--blue)'
                              : 'var(--green)'
                          }
                        />
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ padding: 10, borderRadius: 8, background: 'var(--surface-muted)', fontSize: '0.9rem' }}>
                  {q.answerText}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length > 100 && (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.9rem', padding: 8 }}>
            Az első 100 találat látható. Használd a keresőt a szűkítéshez!
          </div>
        )}
      </div>
    </div>
  );
}
