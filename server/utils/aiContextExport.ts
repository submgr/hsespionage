import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { QUESTIONS } from '../data/questions'
import { PRESETS } from '../data/presets'
import {
  ROUNDS,
  ROUND_INTRO_SAFETY_SECONDS,
  LEADERBOARD_SAFETY_SECONDS,
} from './gameState'
import { SLOT_SUGGESTIONS } from '../data/studioSuggestions'
import {
  getAllParsedSessions,
  type ParsedSession,
  type PlayerSurveyData,
} from './s3Service'

type VoiceManifestSlot = {
  extra?: string[]
  disabledLegacy?: string[]
}

function catalogPath() {
  return join(process.cwd(), 'admin', 'catalog.json')
}

function voiceManifestPath() {
  return join(process.cwd(), 'public', 'audio', 'voice', 'studio', 'manifest.json')
}

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return fallback
  }
}

function mean(nums: number[]): number | null {
  if (!nums.length) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

function packageSessionForAi(session: ParsedSession) {
  const players = session.start?.players || []
  const idToOrder = new Map(players.map((p) => [p.id, p.join_order]))
  const surveyedIds = new Set(session.surveys.map((s) => s.player_id))

  const pe = session.actions
    .map((a) => a.prediction_error)
    .filter((v): v is number => typeof v === 'number')
  const rt = session.actions
    .map((a) => a.response_time_ms)
    .filter((v): v is number => typeof v === 'number')
  const pts = session.actions
    .map((a) => a.points_awarded)
    .filter((v): v is number => typeof v === 'number')

  const surveys = session.surveys.map((s) => {
    const { player_id: _playerId, type: _type, ...rest } = s as PlayerSurveyData & { type?: string }
    return {
      join_order: idToOrder.get(s.player_id) ?? null,
      ...rest,
    }
  })

  const completedSurveys = session.end?.completed_surveys_count ?? session.surveys.length
  const totalPlayers = session.start?.total_players ?? players.length

  return {
    filename: session.filename,
    room_code: session.start?.room_code || session.filename.split('_')[1] || '',
    condition: session.start?.condition || (session.filename.includes('control') ? 'control' : 'treatment'),
    preset: session.start?.preset,
    group_name: session.start?.group_name,
    group_type: session.start?.group_type,
    facilitator: session.start?.facilitator,
    notes: session.start?.notes,
    irb_protocol: session.start?.irb_protocol,
    started_at: session.start?.started_at,
    finished_at: session.end?.finished_at,
    total_players: totalPlayers,
    completed_surveys: completedSurveys,
    completion_rate: totalPlayers > 0 ? completedSurveys / totalPlayers : null,
    cta_clicks: session.end?.cta_clicks_count ?? session.surveys.filter((s) => s.cta_clicked).length,
    actions_count: session.actions.length,
    source: session.source,
    players: players.map((p) => ({
      join_order: p.join_order,
      final_score: p.final_score,
      completed_survey: surveyedIds.has(p.id),
    })),
    surveys,
    gameplay_summary: {
      mean_prediction_error: mean(pe),
      mean_response_time_ms: mean(rt),
      mean_points_awarded: mean(pts),
    },
  }
}

const ANNOTATIONS = {
  overview: [
    'ВШЭшпионаж (hsejackbox) — Jackbox-подобная trivia-игра для экскурсий ВШЭ.',
    'RCT: treatment (preset sci-belonging) vs control (preset control-trivia).',
    'Этот JSON — контекст для ИИ: правила, пресеты, опросник, схема логов, голос и выбранные эксперименты.',
    'Имена игроков и player_id убраны (join_order). Facilitator и школа (group_name) сохраняются.',
  ].join(' '),

  how_to_use_with_ai: [
    'Скопируйте JSON в Claude/ChatGPT и сформулируйте задачу.',
    'experiments — только сессии, отмеченные админом перед экспортом.',
  ].join(' '),

  fields: {
    'meta.selectedExperimentCount': 'Сколько сессий админ включил в дамп.',
    'experiments[]': 'Выбранные сессии: метаданные, анонимные анкеты, сводка геймплея.',
    'experiments[].group_name': 'Название группы / номер школы (cluster id).',
    'experiments[].group_type': 'Тип группы (например «10 класс»).',
    'experiments[].facilitator': 'Кто провёл сессию.',
    'experiments[].total_players': 'Сколько человек играло.',
    'experiments[].completed_surveys': 'Сколько завершили пост-анкету.',
    'experiments[].completion_rate': 'completed_surveys / total_players.',
    'experiments[].players': 'join_order, final_score, completed_survey.',
    'experiments[].surveys': 'Ответы анкеты без player_id; привязка через join_order.',
    'experiments[].gameplay_summary': 'Средние prediction_error / response_time / points.',
    'presets.*.id': 'sci-belonging = treatment; control-trivia = control.',
    'Question.correctPercentage': 'Истинный процент 0–100.',
    'survey.items[].key': 'Ключ в SurveyAnswers / PlayerSurveyData.',
    'researchLog.format': 'JSONL: session_start → game_action* → survey_response* → session_end.',
  },
} as const

const SURVEY_ITEMS = [
  {
    step: 0,
    type: 'likert' as const,
    key: 'retrospective_doubt',
    range: [1, 5] as [number, number],
    question: 'Вспомните начало экскурсии: насколько сильно вы сомневались в своих силах преуспеть в университете до этой игры?',
    labels: [
      'Совсем не сомневался(лась)',
      'Слабо сомневался(лась)',
      'Умеренно / Средне',
      'Сильно сомневался(лась)',
      'Очень сильно сомневался(лась)',
    ],
  },
  {
    step: 1,
    type: 'likert' as const,
    key: 'belonging_succeed',
    range: [1, 5] as [number, number],
    question: '«Люди вроде меня могут добиться успеха в этом университете»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 2,
    type: 'likert' as const,
    key: 'belonging_fit',
    range: [1, 5] as [number, number],
    question: '«Я уверен(а), что смогу вписаться в студенческое сообщество этого университета»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 3,
    type: 'likert' as const,
    key: 'imposter_fear',
    range: [1, 5] as [number, number],
    question: '«Боюсь, если поступлю, окружающие поймут, что я не такой умный(ая), как кажусь»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 4,
    type: 'likert' as const,
    key: 'identity_threat',
    range: [1, 5] as [number, number],
    question: '«Беспокоюсь, что в случае неудачи люди подумают: «Ну, от таких, как он/она, другого и не ждали»»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 5,
    type: 'ios' as const,
    key: 'ios_overlap',
    range: [1, 7] as [number, number],
    question: 'Насколько близко вы чувствуете себя к университету прямо сейчас?',
    labels: [
      '1 — Совсем отдельно (нет связи)',
      '2 — Небольшое сближение',
      '3 — Легкая связь',
      '4 — Заметная связь',
      '5 — Тесная связь',
      '6 — Очень близкая связь',
      '7 — Полное слияние (чувствую себя частью)',
    ],
  },
  {
    step: 6,
    type: 'final_intent' as const,
    key: 'intent_to_apply',
    range: [1, 10] as [number, number],
    question: 'Оцените, насколько бы вы хотели подать заявку на поступление в ВШЭ:',
    notes: 'На этом же шаге обязательны age_category и gender.',
  },
]

export async function buildAiContextExport(options?: {
  includeQuestionBank?: boolean
  sessionFilenames?: string[]
}) {
  const includeQuestionBank = options?.includeQuestionBank !== false
  const wanted = new Set(
    (options?.sessionFilenames || [])
      .map((f) => f.trim())
      .filter(Boolean)
      .map((f) => f.split(/[/\\]/).pop()!),
  )

  const catalog = await readJsonFile<{
    cueMs?: number
    noiseSec?: number
    headSec?: number
    slots?: Array<{
      id: string
      group?: string
      title?: string
      hint?: string
      maxSeconds?: number
      legacy?: Array<{ src: string; label?: string }>
    }>
  }>(catalogPath(), { slots: [] })

  const voiceManifest = await readJsonFile<Record<string, VoiceManifestSlot>>(
    voiceManifestPath(),
    {},
  )

  const publishedManifestSummary = Object.fromEntries(
    Object.entries(voiceManifest).map(([slotId, entry]) => [
      slotId,
      {
        extraCount: entry.extra?.length ?? 0,
        disabledLegacyCount: entry.disabledLegacy?.length ?? 0,
        extraSample: (entry.extra ?? []).slice(0, 3),
        disabledLegacySample: (entry.disabledLegacy ?? []).slice(0, 3),
      },
    ]),
  )

  let experiments: ReturnType<typeof packageSessionForAi>[] = []
  let missingSessions: string[] = []
  if (wanted.size > 0) {
    const all = await getAllParsedSessions()
    const byName = new Map(all.map((s) => [s.filename, s]))
    for (const name of wanted) {
      const session = byName.get(name)
      if (session) experiments.push(packageSessionForAi(session))
      else missingSessions.push(name)
    }
    experiments.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))
  }

  return {
    meta: {
      exportedAt: new Date().toISOString(),
      app: 'hsejackbox',
      appTitle: 'ВШЭшпионаж',
      purpose: 'ai_context',
      irbProtocolDefault: 'HSE-IRB-2026-RCT-01',
      includeQuestionBank,
      selectedExperimentCount: experiments.length,
      missingSessions,
      sources: [
        'server/utils/gameState.ts',
        'server/data/presets.ts',
        'server/data/questions.ts',
        'server/utils/s3Service.ts',
        'app/components/player/ResearchSurveyCard.vue',
        'app/composables/useGameFlow.ts',
        'server/data/studioSuggestions.ts',
        'admin/catalog.json',
        'public/audio/voice/studio/manifest.json',
        'data/sessions + S3 sessions (selected experiments only)',
      ],
    },

    annotations: ANNOTATIONS,

    experiments,

    rct: {
      design: {
        treatment: {
          condition: 'treatment',
          defaultPreset: 'sci-belonging',
          intent: 'Prediction error + нормализация сомнений / belonging / imposter themes.',
        },
        control: {
          condition: 'control',
          defaultPreset: 'control-trivia',
          intent: 'Нейтральные факты о кампусе без эмоционального контекста self-worth.',
        },
        primaryOutcomesHint: [
          'intent_to_apply',
          'ios_overlap',
          'belonging_succeed',
          'belonging_fit',
          'imposter_fear',
          'identity_threat',
          'cta_clicked',
        ],
        sessionCreatePath: '/create',
        adminPath: '/admin',
      },
    },

    game: {
      rounds: ROUNDS,
      animationBufferSeconds: 10,
      safetyTimers: {
        roundIntroSafetySeconds: ROUND_INTRO_SAFETY_SECONDS,
        leaderboardSafetySeconds: LEADERBOARD_SAFETY_SECONDS,
      },
      statuses: [
        'LOBBY',
        'PLAYING',
        'ROUND_RESULTS',
        'ROUND_INTRO',
        'ROUND_LEADERBOARD',
        'SURVEY',
        'GAME_OVER',
      ],
      clientScenes: [
        'lobby',
        'game_intro',
        'countdown',
        'round_intro',
        'question_intro',
        'question',
        'results',
        'round_leaderboard',
        'survey',
        'game_over',
      ],
      clientSequences: {
        openRound: ['game_intro', 'countdown', 'round_intro', 'question_intro', 'question'],
        nextQuestion: ['question_intro', 'question'],
        nextRound: ['round_intro', 'question_intro', 'question'],
      },
      sceneHoldMs: { round_intro: 4000 },
      questionLayout: {
        totalQuestionsPerGame: 11,
        slider: { indices: [0, 1, 2, 3], questionCount: 4 },
        higher_lower: { indices: [4, 5, 6, 7], pairs: 2, note: 'Каждая пара = 2 Question' },
        ordering: { indices: [8, 9, 10], triplets: 1, note: 'Одна тройка = 3 Question, порядок убывания %' },
      },
      scoring: {
        slider: [
          { maxDiff: 0, points: 1200, label: 'Точное попадание' },
          { maxDiff: 3, points: 1000, label: 'Идеально (±3%)' },
          { maxDiff: 8, points: 800, label: 'Очень близко (±8%)' },
          { maxDiff: 15, points: 600, label: 'Хорошо (±15%)' },
          { maxDiff: 25, points: 400, label: 'Неплохо (±25%)' },
          { maxDiff: 35, points: 200, label: 'Тепло (±35%)' },
          { maxDiff: 45, points: 100, label: 'На радаре (±45%)' },
          { maxDiff: null, points: 0, label: 'Мимо (>45%)' },
        ],
        higher_lower: { correct: 1000, incorrect: 0 },
        ordering: {
          allThreePositions: 3000,
          exactlyOnePosition: 1000,
          otherwise: 0,
          note: '2 из 3 верных позиций без полного совпадения = 0 (так в коде).',
        },
        confidence_unused_in_current_rounds: {
          hit_window_le_5: 5000,
          hit_window_le_10: 3000,
          hit_window_le_20: 2000,
          hit_window_wider: 1000,
          miss: 0,
        },
      },
    },

    presets: Object.fromEntries(
      Object.entries(PRESETS).map(([id, preset]) => [
        id,
        {
          id: preset.id,
          name: preset.name,
          description: preset.description,
          emoji: preset.emoji,
          questionCount: preset.questions.length,
          questions: preset.questions.map((q, index) => ({
            index,
            layoutHint:
              index <= 3
                ? 'round1_slider'
                : index <= 7
                  ? `round2_higher_lower_pair_${Math.floor((index - 4) / 2) + 1}`
                  : 'round3_ordering_triplet',
            ...q,
          })),
        },
      ]),
    ),

    ...(includeQuestionBank
      ? {
          questionBank: {
            count: QUESTIONS.length,
            note: 'Fallback bank (server/data/questions.ts). RCT sessions normally use presets above.',
            questions: QUESTIONS,
          },
        }
      : {}),

    survey: {
      totalSteps: 7,
      items: SURVEY_ITEMS,
      demographics: {
        age_category: ['<15', '15', '16', '17', '18+'],
        gender: [
          { value: 'male', label: 'Мужской' },
          { value: 'female', label: 'Женский' },
        ],
      },
      cta: {
        label: 'Перейти на сайт приёмной комиссии / ba.hse.ru',
        url: 'https://ba.hse.ru/',
        loggedAs: 'cta_clicked + optional cta_timestamp on PlayerSurveyData / session_end.cta_clicks_count',
      },
    },

    researchLog: {
      format: 'jsonl',
      storage: {
        local: 'data/sessions/',
        s3: 's3://hsespionage-data/sessions/',
      },
      recordOrder: ['session_start', 'game_action*', 'survey_response*', 'session_end'],
      schemas: {
        session_start: {
          type: 'session_start',
          room_code: 'string',
          condition: 'treatment | control',
          preset: 'string?',
          group_name: 'string?',
          group_type: 'string?',
          facilitator: 'string?',
          notes: 'string?',
          irb_protocol: 'string?',
          started_at: 'ISO string',
          total_players: 'number',
          players: [{ id: 'string', name: 'string', join_order: '1-based', avatar: 'DiceBear seed', final_score: 'number' }],
        },
        game_action: {
          type: 'game_action',
          player_id: 'string',
          round_index: 'number',
          round_type: 'slider | higher_lower | ordering | …',
          question_text: 'string?',
          correct_answer: 'number | string | number[]',
          player_guess: 'number | string | number[]',
          prediction_error: 'number?',
          response_time_ms: 'number?',
          points_awarded: 'number?',
          timestamp: 'ISO string',
        },
        survey_response: {
          type: 'survey_response',
          player_id: 'string',
          submitted_at: 'ISO string',
          retrospective_doubt: '1-5?',
          belonging_succeed: '1-5?',
          belonging_fit: '1-5?',
          imposter_fear: '1-5?',
          identity_threat: '1-5?',
          ios_overlap: '1-7?',
          intent_to_apply: '1-10?',
          age_category: '<15|15|16|17|18+?',
          gender: 'male|female?',
          cta_clicked: 'boolean?',
        },
        session_end: {
          type: 'session_end',
          room_code: 'string',
          finished_at: 'ISO string',
          completed_surveys_count: 'number',
          cta_clicks_count: 'number',
        },
      },
    },

    voice: {
      catalog: {
        cueMs: catalog.cueMs,
        noiseSec: catalog.noiseSec,
        headSec: catalog.headSec,
        slotCount: catalog.slots?.length ?? 0,
        slots: (catalog.slots ?? []).map((slot) => ({
          id: slot.id,
          group: slot.group,
          title: slot.title,
          hint: slot.hint,
          maxSeconds: slot.maxSeconds,
          legacyCount: slot.legacy?.length ?? 0,
          legacy: slot.legacy ?? [],
        })),
      },
      suggestions: SLOT_SUGGESTIONS,
      publishedManifestSummary,
    },
  }
}

export type AiContextExport = Awaited<ReturnType<typeof buildAiContextExport>>
