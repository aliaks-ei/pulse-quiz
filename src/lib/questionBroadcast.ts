import type { LiveQuizQuestion, SessionSnapshot } from "@/types/domain"

interface QuestionBroadcast {
  sessionId: string
  revision: number
  startedAt: string
  endsAt: string
  updatedAt: string
  partIndex: number
  partCount: number
  partStart: number
  partEnd: number
  sectionTitle: string | null
  question: Omit<
    LiveQuizQuestion,
    "correctOptionId" | "revealMedia" | "revealText" | "revealTextI18n"
  >
}

// The private channel only accepts database sends. Fall back to the
// authoritative snapshot if the event shape changes across deployments.
export function isQuestionBroadcast(
  value: unknown,
): value is QuestionBroadcast {
  if (!value || typeof value !== "object") return false
  const event = value as QuestionBroadcast
  const q = event.question
  return (
    typeof event.sessionId === "string" &&
    Number.isSafeInteger(event.revision) &&
    Date.parse(event.endsAt) > Date.parse(event.startedAt) &&
    Number.isFinite(Date.parse(event.updatedAt)) &&
    [event.partIndex, event.partCount, event.partStart, event.partEnd].every(
      Number.isInteger,
    ) &&
    typeof q?.id === "string" &&
    typeof q.sectionId === "string" &&
    typeof q.prompt === "string" &&
    Number.isInteger(q.position) &&
    q.position >= event.partStart &&
    q.position <= event.partEnd &&
    Array.isArray(q.options) &&
    q.options.length > 0 &&
    q.options.every(
      (o) => typeof o?.id === "string" && typeof o.text === "string",
    )
  )
}

export function startQuestion(
  current: SessionSnapshot,
  event: QuestionBroadcast,
): SessionSnapshot {
  const {
    question,
    partIndex,
    partCount,
    partStart,
    partEnd,
    startedAt,
    endsAt,
  } = event
  return {
    ...current,
    session: {
      ...current.session,
      phase: "question_active",
      phaseRevision: event.revision,
      currentQuestionIndex: question.position,
      currentSectionId: question.sectionId,
      currentSectionTitle: event.sectionTitle,
      sectionIndex: partIndex,
      sectionCount: partCount,
      partIndex,
      partCount,
      currentSectionStartIndex: partStart,
      currentSectionEndIndex: partEnd,
      currentPartStartIndex: partStart,
      currentPartEndIndex: partEnd,
      questionStartedAt: startedAt,
      questionEndsAt: endsAt,
      phaseStartedAt: startedAt,
      phaseEndsAt: endsAt,
      isPaused: false,
      pausedAt: null,
      updatedAt: event.updatedAt,
    },
    currentQuestion: {
      ...question,
      correctOptionId: null,
      revealText: null,
      revealTextI18n: {},
      revealMedia: null,
    },
    submittedOptionId: null,
    submittedIsCorrect: null,
    submittedPoints: null,
  }
}
