export type AnswerCertainty = 'confirmed' | 'uncertain' | 'law' | 'unmarked';

export interface QuestionOption {
  id: string;
  label: string; // e.g. 'a', 'b', 'c', 'd'
  text: string;
  isCorrect: boolean;
  certainty: AnswerCertainty;
}

export interface Question {
  id: string;
  section?: string;
  prompt: string;
  options: QuestionOption[];
  /** For flashcard / open-ended questions without multiple choice options */
  answerText?: string;
  note?: string;
  pageNumber?: number;
  /** User's local study stats */
  stats: {
    attempts: number;
    correct: number;
    lastAnsweredAt?: number;
    lastCorrect?: boolean;
    known?: boolean;
  };
}

export interface Deck {
  id: string;
  title: string;
  sourceFileName: string;
  createdAt: number;
  updatedAt: number;
  questions: Question[];
}

export type QuizMode = 'practice' | 'exam';
export type QuestionFilter =
  | 'all'
  | 'unknown'
  | 'known'
  | 'wrong'
  | 'unanswered'
  | 'uncertain'
  | 'law'
  | 'unmarked'
  | 'uncertain_or_unmarked';
