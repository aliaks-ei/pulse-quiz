// Soft limits the quiz editor enforces with `maxlength`. Past these lengths a
// question no longer fits a TV and a phone screen at a readable size. The
// database does not enforce them, so older quizzes can still hold longer text
// and the game screens must still lay it out.
export const QUESTION_PROMPT_MAX_LENGTH = 250
export const ANSWER_TEXT_MAX_LENGTH = 100
