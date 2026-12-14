import type { AnswerCertainty, Question, QuestionOption } from '../types';

export interface ParsedLine {
  text: string;
  certainty: AnswerCertainty;
  pageNumber?: number;
}

function makeId(prefix: string, index: number): string {
  return `${prefix}-${index}-${Math.random().toString(36).slice(2, 7)}`;
}

const OPTION_PUNCT_RE = /^([*✓•]?\s*)([a-fA-F])([.)])\s*(.*)$/;
const OPTION_BARE_RE = /^([b-fB-F])\s+(.+)$/;
const OPTION_BARE_A_RE = /^a\s+(.+)$/;
const ANSWER_KEY_RE = /^(?:helyes(?:\s+válasz)?|válasz|megoldás|answer)\s*[:\-]\s*([a-fA-F](?:\s*,\s*[a-fA-F])*)$/i;
const SECTION_RE = /^(?:[IVXLCDM]+\.\s*[A-ZÁÉÍÓÖŐÚÜŰ0-9].{3,}|[A-ZÁÉÍÓÖŐÚÜŰ\s\-+()0-9]{12,})$/;

export function parseStructuredLines(lines: ParsedLine[]): Question[] {
  const questions: Question[] = [];
  let currentSection: string | undefined;

  let currentPromptLines: string[] = [];
  let currentOptions: QuestionOption[] = [];
  let currentPageNumber: number | undefined;
  let state: 'idle' | 'question' | 'options' = 'idle';

  const flushQuestion = () => {
    const prompt = currentPromptLines.join(' ').replace(/\s+/g, ' ').trim();
    if (prompt && currentOptions.length >= 2) {
      // Ensure at least certainty-marked options have isCorrect = true
      const normalizedOptions = currentOptions.map((opt) => ({
        ...opt,
        text: opt.text.replace(/\s+/g, ' ').trim(),
        isCorrect: opt.isCorrect || opt.certainty === 'confirmed' || opt.certainty === 'uncertain',
      }));

      questions.push({
        id: makeId('q', questions.length),
        section: currentSection,
        prompt,
        options: normalizedOptions,
        pageNumber: currentPageNumber,
        stats: {
          attempts: 0,
          correct: 0,
        },
      });
    }
    currentPromptLines = [];
    currentOptions = [];
    currentPageNumber = undefined;
    state = 'idle';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let text = line.text.trim();
    if (!text) continue;

    // Check explicit answer key line like "Helyes: b"
    const keyMatch = text.match(ANSWER_KEY_RE);
    if (keyMatch && currentOptions.length > 0) {
      const letters = keyMatch[1]
        .toLowerCase()
        .split(',')
        .map((s) => s.trim());
      for (const opt of currentOptions) {
        if (letters.includes(opt.label.toLowerCase())) {
          opt.isCorrect = true;
          opt.certainty = 'confirmed';
        }
      }
      continue;
    }

    // Check section header (only when not in the middle of options, or when it clearly starts a Roman-numeral section)
    if (
      (state === 'idle' || (state === 'options' && currentOptions.length >= 2)) &&
      /^[IVXLCDM]+\.\s*[A-ZÁÉÍÓÖŐÚÜŰ]/.test(text) &&
      text.length < 140
    ) {
      flushQuestion();
      currentSection = text;
      continue;
    }

    // Check standard option: a), a., *a), etc.
    const punctMatch = text.match(OPTION_PUNCT_RE);
    if (punctMatch) {
      const prefixMarker = punctMatch[1].trim();
      const label = punctMatch[2].toLowerCase();
      let optText = punctMatch[4].trim();

      // Check if option text itself has a leading * or [x]
      let markedCorrect = prefixMarker.length > 0;
      if (/^(\*|\[x\]|✓)\s*/i.test(optText)) {
        markedCorrect = true;
        optText = optText.replace(/^(\*|\[x\]|✓)\s*/i, '').trim();
      }
      if (/\s*\*$/.test(optText)) {
        markedCorrect = true;
        optText = optText.replace(/\s*\*$/, '').trim();
      }

      // If we already have >=2 options and encounter 'a)'/'a.' again, check if it's a typo for 'd)'
      // (e.g. in Hungarian PDFs where a, b, c, a appears) vs a brand new question.
      // Usually a brand new question has a prompt before 'a)', so if label === 'a' and currentOptions.length === 3
      // and previous labels were a, b, c, treat it as 'd' (continuation of current question).
      let effectiveLabel = label;
      if (
        label === 'a' &&
        currentOptions.length === 3 &&
        currentOptions[0].label === 'a' &&
        currentOptions[1].label === 'b' &&
        currentOptions[2].label === 'c'
      ) {
        effectiveLabel = 'd';
      } else if (label === 'a' && state === 'options' && currentOptions.length >= 4) {
        flushQuestion();
      }

      const certainty: AnswerCertainty = markedCorrect
        ? 'confirmed'
        : line.certainty !== 'unmarked'
        ? line.certainty
        : 'unmarked';

      currentOptions.push({
        id: makeId('opt', currentOptions.length),
        label: effectiveLabel,
        text: optText,
        isCorrect: certainty === 'confirmed' || certainty === 'uncertain',
        certainty,
      });
      state = 'options';
      continue;
    }

    // Check bare option without ) or . (e.g. "b Ha a bíróság..." or "a ha a kérelmező...")
    if (state === 'options' && currentOptions.length >= 1) {
      const bareMatch = text.match(OPTION_BARE_RE);
      if (bareMatch) {
        const label = bareMatch[1].toLowerCase();
        const lastLabel = currentOptions[currentOptions.length - 1].label;
        // Only treat as next option if label follows alphabetically (e.g. b after a, c after b, d after c)
        if (label.charCodeAt(0) === lastLabel.charCodeAt(0) + 1) {
          currentOptions.push({
            id: makeId('opt', currentOptions.length),
            label,
            text: bareMatch[2].trim(),
            isCorrect: line.certainty === 'confirmed' || line.certainty === 'uncertain',
            certainty: line.certainty,
          });
          continue;
        }
      }
    }

    // Check bare "a ..." when in question state and next lines look like "b ..."
    if (state === 'question' && currentPromptLines.length > 0) {
      const bareAMatch = text.match(OPTION_BARE_A_RE);
      if (bareAMatch) {
        // Look ahead up to 4 lines for "b " or "b)" or "b."
        const lookahead = lines.slice(i + 1, i + 5).some((l) => /^b([.)]|\s+)/i.test(l.text.trim()));
        if (lookahead) {
          currentOptions.push({
            id: makeId('opt', currentOptions.length),
            label: 'a',
            text: bareAMatch[1].trim(),
            isCorrect: line.certainty === 'confirmed' || line.certainty === 'uncertain',
            certainty: line.certainty,
          });
          state = 'options';
          continue;
        }
      }
    }

    // Otherwise, it's either a continuation of the last option, or the start of a new question, or continuation of prompt
    if (state === 'options') {
      // Heuristic: Does this line start a NEW question?
      // A new question usually starts with an uppercase letter (or number like "12.") AND either:
      // - we already have >= 3 options (or >= 2 options and the line ends with ? / : / … or next lines have options),
      // - OR the previous option ended with sentence punctuation (. ? !) and this line looks like a question/title.
      const prevOpt = currentOptions[currentOptions.length - 1];
      const looksLikeNewQuestion =
        currentOptions.length >= 2 &&
        (/^[A-ZÁÉÍÓÖŐÚÜŰ0-9]/.test(text) || /^„/.test(text)) &&
        (text.endsWith('?') ||
          text.endsWith('…') ||
          text.endsWith('...') ||
          text.endsWith(':') ||
          currentOptions.length >= 4 ||
          (prevOpt && /[.!?]$/.test(prevOpt.text.trim())));

      // Also check if a single-line option wrapped onto the next line with lowercase or continuation
      if (looksLikeNewQuestion && currentOptions.length >= 3) {
        flushQuestion();
        if (SECTION_RE.test(text) && text.length < 140) {
          currentSection = text;
        } else {
          currentPromptLines.push(text);
          currentPageNumber = line.pageNumber;
          state = 'question';
        }
      } else if (looksLikeNewQuestion && currentOptions.length === 2 && (text.endsWith('?') || text.endsWith(':'))) {
        flushQuestion();
        currentPromptLines.push(text);
        currentPageNumber = line.pageNumber;
        state = 'question';
      } else {
        // Continuation of the last option (wrapped line)
        prevOpt.text = `${prevOpt.text} ${text}`.trim();
        if (line.certainty === 'confirmed') {
          prevOpt.certainty = 'confirmed';
          prevOpt.isCorrect = true;
        } else if (line.certainty === 'uncertain' && prevOpt.certainty === 'unmarked') {
          prevOpt.certainty = 'uncertain';
          prevOpt.isCorrect = true;
        }
      }
    } else {
      // state === 'idle' or 'question'
      if (state === 'idle' && SECTION_RE.test(text) && text.length < 140 && !text.endsWith('?')) {
        currentSection = text;
        continue;
      }
      if (currentPageNumber === undefined) currentPageNumber = line.pageNumber;
      // Strip leading question number like "1. " if present
      const cleaned = currentPromptLines.length === 0 ? text.replace(/^\d{1,4}\.\s+/, '') : text;
      currentPromptLines.push(cleaned);
      state = 'question';
    }
  }

  flushQuestion();
  return questions;
}

/**
 * Parse plain text / Markdown (.txt, .md) into Questions.
 * Supports both multiple-choice (a/b/c/d) and Q&A flashcards (K:/V: or Q:/A:).
 */
export function parsePlainTextToQuestions(rawText: string): Question[] {
  const rawLines = rawText.split(/\r?\n/);

  // First check if it's Q&A flashcard style (K: ... / V: ... or Q: ... / A: ...)
  const qaMatches = rawLines.filter((l) => /^(K|Q|Kérdés)\s*:/i.test(l.trim())).length;
  if (qaMatches >= 2) {
    const questions: Question[] = [];
    let currentQ = '';
    let currentA = '';
    let mode: 'q' | 'a' | null = null;

    const flushQA = () => {
      if (currentQ.trim() && currentA.trim()) {
        questions.push({
          id: makeId('q', questions.length),
          prompt: currentQ.trim(),
          options: [],
          answerText: currentA.trim(),
          stats: { attempts: 0, correct: 0 },
        });
      }
      currentQ = '';
      currentA = '';
      mode = null;
    };

    for (const line of rawLines) {
      const t = line.trim();
      if (!t || t === '---') {
        if (currentQ && currentA) flushQA();
        continue;
      }
      if (/^(K|Q|Kérdés)\s*:/i.test(t)) {
        if (currentQ && currentA) flushQA();
        currentQ = t.replace(/^(K|Q|Kérdés)\s*:\s*/i, '');
        mode = 'q';
      } else if (/^(V|A|Válasz)\s*:/i.test(t)) {
        currentA = t.replace(/^(V|A|Válasz)\s*:\s*/i, '');
        mode = 'a';
      } else if (mode === 'q') {
        currentQ += ' ' + t;
      } else if (mode === 'a') {
        currentA += '\n' + t;
      }
    }
    flushQA();
    if (questions.length > 0) return questions;
  }

  const parsedLines: ParsedLine[] = rawLines
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => ({
      text: l,
      certainty: 'unmarked' as AnswerCertainty,
    }));

  return parseStructuredLines(parsedLines);
}
