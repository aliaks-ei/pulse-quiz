// Seed data for mock mode. It is shaped to reach every screen:
// - a host with quizzes in each library state (live, room open, ready, empty)
// - a trashed quiz, which the library must hide
// - finished sessions for the history page and the results screen
// - a "studio" session that the mock panel stages into any game phase
// - question and reveal pictures in every common aspect ratio

import type { GameQuestionRow, I18nMapRow } from "@/types/dbRows"
import type { AvatarKey } from "@/types/domain"
import { computeSourceHash } from "@/lib/localized"

import type {
  MockDb,
  MockGame,
  MockMediaAsset,
  MockPlayer,
  MockSession,
} from "@/mocks/db"
import {
  mockImageMedia,
  uploadedAvatarUrl,
  type MockImageKey,
} from "@/mocks/images"

function fixedId(group: number, index: number) {
  return `00000000-0000-4000-8${group.toString(16).padStart(3, "0")}-${index
    .toString(16)
    .padStart(12, "0")}`
}

export const MOCK_IDS = {
  hostUser: fixedId(1, 1),
  playerUser: fixedId(1, 2),
  emptyHostUser: fixedId(1, 3),
  pictureGame: fixedId(2, 1),
  studioGame: fixedId(2, 2),
  textGame: fixedId(2, 3),
  capitalsGame: fixedId(2, 4),
  draftGame: fixedId(2, 5),
  trashedGame: fixedId(2, 6),
  studioSession: fixedId(3, 1),
  lobbySession: fixedId(3, 2),
  pastSessions: [fixedId(3, 3), fixedId(3, 4), fixedId(3, 5)],
}

export const MOCK_INVITE_CODES = {
  studio: "STAGE234",
  lobby: "PARTY234",
}

export const MOCK_EMAILS = {
  host: "host@pulse.mock",
  emptyHost: "new-host@pulse.mock",
}

const DAY_MS = 24 * 60 * 60 * 1000

function ago(ms: number) {
  return new Date(Date.now() - ms).toISOString()
}

function i18n(entries: Partial<Record<"ru" | "pl" | "be", string>>) {
  const map: NonNullable<I18nMapRow> = {}
  for (const [locale, text] of Object.entries(entries)) {
    map[locale] = { text, source_hash: computeSourceHash(text) }
  }
  return map
}

interface QuestionSeed {
  prompt: string
  options: [string, string, string, string]
  /** Index of the right answer in options. */
  correct: number
  media?: MockImageKey
  reveal?: MockImageKey
  revealText?: string
  seconds?: number
  points?: number
  promptI18n?: NonNullable<I18nMapRow>
}

interface SectionSeed {
  title: string
  titleI18n?: NonNullable<I18nMapRow>
  intermission?: "inherit" | "timer" | "manual"
  intermissionSeconds?: number
  questions: QuestionSeed[]
}

interface GameSeed {
  id: string
  ownerId: string
  title: string
  titleI18n?: NonNullable<I18nMapRow>
  updatedAgoMs: number
  manualQuestionAdvance?: boolean
  revealSeconds?: number
  sections: SectionSeed[]
  deleted?: boolean
}

function buildGame(seed: GameSeed, group: number): MockGame {
  let sequence = 0
  const nextId = () => fixedId(group, ++sequence)
  const questions: GameQuestionRow[] = []

  const sections = seed.sections.map((section, sectionIndex) => {
    const sectionId = nextId()
    const questionIds = section.questions.map((question) => {
      const optionIds = question.options.map(() => nextId())
      const row: GameQuestionRow = {
        id: nextId(),
        section_id: sectionId,
        position: questions.length,
        prompt: question.prompt,
        prompt_i18n: question.promptI18n ?? {},
        duration_seconds: question.seconds ?? 30,
        points: question.points ?? 1,
        correct_option_id: optionIds[question.correct],
        media: question.media ? mockImageMedia(question.media) : null,
        reveal_media: question.reveal ? mockImageMedia(question.reveal) : null,
        reveal_text: question.revealText ?? null,
        reveal_text_i18n: {},
        options: question.options.map((text, index) => ({
          id: optionIds[index],
          text,
          text_i18n: {},
        })),
      }
      questions.push(row)
      return row.id
    })

    return {
      id: sectionId,
      position: sectionIndex,
      title: section.title,
      title_i18n: section.titleI18n ?? {},
      intermission_mode: section.intermission ?? "inherit",
      intermission_seconds: section.intermissionSeconds ?? null,
      question_ids: questionIds,
    }
  })

  const updatedAt = ago(seed.updatedAgoMs)

  return {
    id: seed.id,
    title: seed.title,
    primary_locale: "en",
    title_i18n: seed.titleI18n ?? {},
    owner_id: seed.ownerId,
    default_question_points: 1,
    default_section_intermission_seconds: 10,
    default_answer_reveal_seconds: seed.revealSeconds ?? 6,
    manual_question_advance: seed.manualQuestionAdvance ?? false,
    created_at: ago(seed.updatedAgoMs + 7 * DAY_MS),
    updated_at: updatedAt,
    questions,
    sections,
    deleted_at: seed.deleted ? ago(DAY_MS) : null,
  }
}

// One question per common picture shape, plus reveal pictures in a different
// shape, so each layout meets every pairing.
const pictureSections: SectionSeed[] = [
  {
    title: "Landscape",
    questions: [
      {
        prompt: "Which planet has the longest day?",
        options: ["Venus", "Mercury", "Mars", "Jupiter"],
        correct: 0,
        media: "16x9",
        reveal: "9x16",
        revealText: "One day on Venus lasts about 243 Earth days.",
        seconds: 30,
      },
      {
        prompt: "What is the largest desert on Earth?",
        options: ["Antarctica", "Sahara", "Gobi", "Arabian"],
        correct: 0,
        media: "4x3",
        reveal: "4x3",
        revealText: "A desert is defined by low rainfall, not by heat.",
        seconds: 30,
      },
      {
        prompt: "Which element has the chemical symbol Fe?",
        options: ["Iron", "Fluorine", "Lead", "Tin"],
        correct: 0,
        media: "3x2",
        reveal: "1x1",
        seconds: 20,
      },
      {
        prompt: "Which city hosted the first modern Olympic Games in 1896?",
        options: ["Athens", "Paris", "London", "Rome"],
        correct: 0,
        media: "21x9",
        reveal: "16x9",
        revealText: "241 athletes from 14 nations took part.",
        seconds: 30,
        points: 2,
      },
      {
        prompt: "Which mountain range is the longest on land?",
        options: ["The Andes", "The Rockies", "The Himalayas", "The Alps"],
        correct: 0,
        media: "3x1",
        revealText:
          "The Andes run about 7,000 km along the western edge of South America, through seven countries, from Venezuela in the north to the southern tip of Chile and Argentina.",
        seconds: 30,
      },
    ],
  },
  {
    title: "Square and portrait",
    intermission: "manual",
    questions: [
      {
        prompt: "How many keys does a standard piano have?",
        options: ["88", "76", "92", "64"],
        correct: 0,
        media: "1x1",
        reveal: "3x2",
        seconds: 20,
      },
      {
        prompt: "Which painter cut off part of his own ear?",
        options: [
          "Vincent van Gogh",
          "Claude Monet",
          "Pablo Picasso",
          "Salvador Dalí",
        ],
        correct: 0,
        media: "4x5",
        reveal: "3x4",
        revealText: "He did it in Arles, in December 1888.",
        seconds: 30,
      },
      {
        prompt: "What is the tallest animal in the world?",
        options: ["Giraffe", "African elephant", "Ostrich", "Moose"],
        correct: 0,
        media: "3x4",
        reveal: "2x3",
        seconds: 20,
      },
      {
        prompt: "Which ocean is the deepest?",
        options: ["Pacific", "Atlantic", "Indian", "Arctic"],
        correct: 0,
        media: "2x3",
        reveal: "21x9",
        revealText: "The Mariana Trench goes down almost 11 km.",
        seconds: 30,
      },
      {
        prompt: "Which language has the most native speakers?",
        options: ["Mandarin Chinese", "Spanish", "English", "Hindi"],
        correct: 0,
        media: "9x16",
        reveal: "16x9",
        seconds: 30,
        points: 2,
      },
      {
        prompt: "How many minutes are there in one day?",
        options: ["1,440", "1,240", "1,600", "2,400"],
        correct: 0,
        media: "9x19.5",
        reveal: "9x19.5",
        seconds: 30,
      },
    ],
  },
  {
    title: "Edge cases",
    intermission: "timer",
    intermissionSeconds: 15,
    questions: [
      {
        prompt: "Which bird can fly backwards?",
        options: ["Hummingbird", "Swift", "Kingfisher", "Sparrow"],
        correct: 0,
        media: "tiny-4x3",
        reveal: "huge-3x2",
        seconds: 20,
      },
      {
        prompt: "In which year did people first walk on the Moon?",
        options: ["1969", "1965", "1972", "1959"],
        correct: 0,
        media: "huge-3x2",
        reveal: "tiny-4x3",
        seconds: 20,
      },
      {
        prompt: "Which gas do plants take in from the air?",
        options: ["Carbon dioxide", "Oxygen", "Nitrogen", "Helium"],
        correct: 0,
        reveal: "16x9",
        revealText: "Only the reveal has a picture on this question.",
        seconds: 20,
      },
      {
        prompt: "What is the capital of Canada?",
        options: ["Ottawa", "Toronto", "Vancouver", "Montreal"],
        correct: 0,
        revealText: "This question has no pictures at all.",
        seconds: 20,
        points: 3,
      },
    ],
  },
]

// Answers that are not the first option, so a layout cannot rely on position.
function shuffleCorrect(sections: SectionSeed[]): SectionSeed[] {
  let turn = 0
  return sections.map((section) => ({
    ...section,
    questions: section.questions.map((question) => {
      const shift = turn++ % 4
      const options = [...question.options]
      const [right] = options.splice(question.correct, 1)
      options.splice(shift, 0, right)
      return {
        ...question,
        options: options as QuestionSeed["options"],
        correct: shift,
      }
    }),
  }))
}

const textSections: SectionSeed[] = [
  {
    title: "Long text",
    questions: [
      {
        prompt:
          "A question that is far longer than most hosts would ever write, to check how the prompt wraps on a TV and on a narrow phone: which famous scientist, born in 1867 in Warsaw, became the first person to win Nobel Prizes in two different sciences?",
        options: [
          "Maria Skłodowska-Curie",
          "Lise Meitner, who co-discovered nuclear fission with Otto Hahn",
          "Rosalind Franklin",
          "Dorothy Crowfoot Hodgkin, who described the structure of penicillin",
        ],
        correct: 0,
        seconds: 45,
      },
      {
        prompt: "Pick the longest German word that is still in common use.",
        options: [
          "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz",
          "Donaudampfschifffahrtsgesellschaftskapitän",
          "Kraftfahrzeughaftpflichtversicherung",
          "Streichholzschächtelchen",
        ],
        correct: 2,
        seconds: 45,
      },
      {
        prompt: "2 + 2?",
        options: ["4", "5", "22", "Fish"],
        correct: 0,
        seconds: 10,
      },
      {
        prompt: "Which emoji is a fox?",
        options: ["🦊", "🐺", "🐶", "🐱"],
        correct: 0,
        media: "4x3",
        seconds: 20,
      },
    ],
  },
]

const capitalsSections: SectionSeed[] = [
  {
    title: "Europe",
    titleI18n: i18n({ ru: "Европа", pl: "Europa", be: "Еўропа" }),
    questions: [
      {
        prompt: "What is the capital of Poland?",
        promptI18n: i18n({
          ru: "Какая столица Польши?",
          pl: "Jaka jest stolica Polski?",
        }),
        options: ["Warsaw", "Kraków", "Gdańsk", "Wrocław"],
        correct: 0,
      },
      {
        prompt: "What is the capital of Belarus?",
        promptI18n: i18n({
          ru: "Какая столица Беларуси?",
          be: "Якая сталіца Беларусі?",
        }),
        options: ["Minsk", "Brest", "Hrodna", "Vitebsk"],
        correct: 0,
      },
      {
        prompt: "What is the capital of Portugal?",
        options: ["Lisbon", "Porto", "Faro", "Braga"],
        correct: 0,
      },
    ],
  },
  {
    title: "Rest of the world",
    questions: [
      {
        prompt: "What is the capital of Australia?",
        options: ["Canberra", "Sydney", "Melbourne", "Perth"],
        correct: 0,
      },
      {
        prompt: "What is the capital of Japan?",
        options: ["Tokyo", "Osaka", "Kyoto", "Nagoya"],
        correct: 0,
      },
      {
        prompt: "What is the capital of Brazil?",
        options: ["Brasília", "Rio de Janeiro", "São Paulo", "Salvador"],
        correct: 0,
      },
    ],
  },
]

const botSeeds: Array<{ name: string; avatar: AvatarKey; photo?: boolean }> = [
  { name: "Alex", avatar: "avatar-03" },
  { name: "Maria Kowalska-Wiśniewska", avatar: "avatar-05", photo: true },
  { name: "🦊 Foxy", avatar: "avatar-03" },
  { name: "Дзмітрый", avatar: "avatar-04" },
  { name: "Zoe", avatar: "avatar-02" },
  { name: "Sam", avatar: "avatar-06" },
  { name: "Priya", avatar: "avatar-01" },
  { name: "Long Name That Will Not Fit Anywhere", avatar: "avatar-02" },
]

interface SessionSeed {
  id: string
  gameId: string
  inviteCode: string
  title: string
  createdAgoMs: number
  finishedAgoMs?: number
  /** How many seeded bots join, in order. */
  bots: number
  withYou?: boolean
  scores?: number[]
}

function buildSession(
  seed: SessionSeed,
  group: number,
  photoAssetId: string,
  game: MockGame,
): { session: MockSession; players: MockPlayer[] } {
  let sequence = 0
  const nextId = () => fixedId(group, ++sequence)
  const createdAt = ago(seed.createdAgoMs)
  const firstSection = game.sections?.[0]
  const firstPartEnd = Math.max(
    0,
    (firstSection?.question_ids?.length ?? 1) - 1,
  )

  const host: MockPlayer = {
    id: nextId(),
    session_id: seed.id,
    auth_user_id: MOCK_IDS.hostUser,
    display_name: "Host",
    avatar_key: "avatar-01",
    avatar_asset_id: null,
    role: "host",
    joined_at: createdAt,
    last_seen_at: createdAt,
    is_connected: true,
    is_bot: true,
    score: 0,
  }

  const players: MockPlayer[] = [host]
  if (seed.withYou) {
    players.push({
      id: nextId(),
      session_id: seed.id,
      auth_user_id: MOCK_IDS.playerUser,
      display_name: "You",
      avatar_key: "avatar-05",
      avatar_asset_id: null,
      role: "player",
      joined_at: ago(seed.createdAgoMs - 1000),
      last_seen_at: createdAt,
      is_connected: true,
      is_bot: false,
      score: 0,
    })
  }

  botSeeds.slice(0, seed.bots).forEach((bot, index) => {
    players.push({
      id: nextId(),
      session_id: seed.id,
      auth_user_id: fixedId(9, group * 100 + index),
      display_name: bot.name,
      avatar_key: bot.avatar,
      avatar_asset_id: bot.photo ? photoAssetId : null,
      role: "player",
      joined_at: ago(seed.createdAgoMs - (index + 2) * 4000),
      last_seen_at: createdAt,
      // One player dropped off, so the lobby shows an offline row.
      is_connected: index !== 4,
      is_bot: true,
      score: seed.scores?.[index] ?? 0,
    })
  })

  const finishedAt = seed.finishedAgoMs != null ? ago(seed.finishedAgoMs) : null
  const lastIndex = Math.max(0, game.questions.length - 1)

  return {
    players,
    session: {
      id: seed.id,
      game_id: seed.gameId,
      invite_code: seed.inviteCode,
      title: seed.title,
      created_by: MOCK_IDS.hostUser,
      host_player_id: host.id,
      phase: finishedAt ? "finished" : "lobby",
      phase_revision: 1,
      current_question_index: finishedAt ? lastIndex : 0,
      part_index: 0,
      part_count: Math.max(1, game.sections?.length ?? 1),
      current_part_start_index: 0,
      current_part_end_index: finishedAt ? lastIndex : firstPartEnd,
      question_started_at: null,
      question_ends_at: null,
      phase_started_at: finishedAt ?? createdAt,
      phase_ends_at: null,
      paused_at: null,
      pause_remaining_ms: null,
      finished_at: finishedAt,
      created_at: createdAt,
      updated_at: finishedAt ?? createdAt,
      deleted_at: null,
    },
  }
}

export function createSeed(): MockDb {
  const host = MOCK_IDS.hostUser
  const games = [
    buildGame(
      {
        id: MOCK_IDS.studioGame,
        ownerId: host,
        title: "Aspect Ratio Studio",
        updatedAgoMs: 60 * 60 * 1000,
        manualQuestionAdvance: true,
        sections: shuffleCorrect(pictureSections),
      },
      20,
    ),
    buildGame(
      {
        id: MOCK_IDS.pictureGame,
        ownerId: host,
        title: "Picture Perfect",
        titleI18n: i18n({ ru: "Идеальная картинка", pl: "Idealny obrazek" }),
        updatedAgoMs: 3 * 60 * 60 * 1000,
        sections: shuffleCorrect(pictureSections),
      },
      21,
    ),
    buildGame(
      {
        id: MOCK_IDS.textGame,
        ownerId: host,
        title:
          "Long Answers & Tiny Screens: a quiz with a title long enough to wrap",
        updatedAgoMs: 2 * DAY_MS,
        sections: textSections,
      },
      22,
    ),
    buildGame(
      {
        id: MOCK_IDS.capitalsGame,
        ownerId: host,
        title: "World Capitals",
        titleI18n: i18n({
          ru: "Столицы мира",
          pl: "Stolice świata",
          be: "Сталіцы свету",
        }),
        updatedAgoMs: 5 * DAY_MS,
        sections: capitalsSections,
      },
      23,
    ),
    buildGame(
      {
        id: MOCK_IDS.draftGame,
        ownerId: host,
        title: "Untitled draft",
        updatedAgoMs: 9 * DAY_MS,
        sections: [{ title: "Section 1", questions: [] }],
      },
      24,
    ),
    buildGame(
      {
        id: MOCK_IDS.trashedGame,
        ownerId: host,
        title: "Trashed quiz (should stay hidden)",
        updatedAgoMs: 20 * DAY_MS,
        sections: capitalsSections,
        deleted: true,
      },
      25,
    ),
  ]

  const gameById = new Map(games.map((game) => [game.id, game]))
  const photoAsset: MockMediaAsset = {
    id: fixedId(4, 1),
    owner_id: fixedId(9, 3101),
    bucket_id: "player-avatars",
    object_path: "mock/avatars/maria.svg",
    status: "ready",
    size_bytes: 48_000,
    created_at: ago(DAY_MS),
    data_url: uploadedAvatarUrl("MK", 200),
  }

  const sessionSeeds: SessionSeed[] = [
    {
      id: MOCK_IDS.studioSession,
      gameId: MOCK_IDS.studioGame,
      inviteCode: MOCK_INVITE_CODES.studio,
      title: "Aspect Ratio Studio",
      createdAgoMs: 10 * 60 * 1000,
      bots: 7,
      withYou: true,
    },
    {
      id: MOCK_IDS.lobbySession,
      gameId: MOCK_IDS.textGame,
      inviteCode: MOCK_INVITE_CODES.lobby,
      title: games[2].title,
      createdAgoMs: 4 * 60 * 1000,
      bots: 8,
    },
    {
      id: MOCK_IDS.pastSessions[0],
      gameId: MOCK_IDS.pictureGame,
      inviteCode: "WXYZ5678",
      title: "Picture Perfect",
      createdAgoMs: 2 * DAY_MS + 3600_000,
      finishedAgoMs: 2 * DAY_MS,
      bots: 8,
      scores: [12, 15, 9, 15, 4, 11, 7, 2],
    },
    {
      id: MOCK_IDS.pastSessions[1],
      gameId: MOCK_IDS.capitalsGame,
      inviteCode: "QRST6789",
      title: "World Capitals",
      createdAgoMs: 9 * DAY_MS + 3600_000,
      finishedAgoMs: 9 * DAY_MS,
      bots: 3,
      scores: [5, 6, 2],
    },
    {
      id: MOCK_IDS.pastSessions[2],
      gameId: MOCK_IDS.capitalsGame,
      inviteCode: "MNPQ2345",
      title: "World Capitals",
      createdAgoMs: 30 * DAY_MS + 3600_000,
      finishedAgoMs: 30 * DAY_MS,
      bots: 1,
      scores: [3],
    },
  ]

  const sessions: MockSession[] = []
  const players: MockPlayer[] = []
  sessionSeeds.forEach((seed, index) => {
    const built = buildSession(
      seed,
      31 + index,
      photoAsset.id,
      gameById.get(seed.gameId)!,
    )
    sessions.push(built.session)
    players.push(...built.players)
  })

  const questionMediaBytes: MockMediaAsset = {
    id: fixedId(4, 2),
    owner_id: host,
    bucket_id: "question-media",
    object_path: "mock/images/seeded-usage.bin",
    status: "ready",
    size_bytes: 180 * 1024 * 1024,
    created_at: ago(5 * DAY_MS),
    data_url: null,
  }

  return {
    version: 1,
    users: [
      {
        id: host,
        email: "host@pulse.mock",
        isAnonymous: false,
        createdAt: ago(60 * DAY_MS),
      },
      {
        id: MOCK_IDS.playerUser,
        email: null,
        isAnonymous: true,
        createdAt: ago(DAY_MS),
      },
      {
        id: MOCK_IDS.emptyHostUser,
        email: MOCK_EMAILS.emptyHost,
        isAnonymous: false,
        createdAt: ago(DAY_MS),
      },
    ],
    games,
    sessions,
    players,
    answers: [],
    mediaAssets: [photoAsset, questionMediaBytes],
  }
}
