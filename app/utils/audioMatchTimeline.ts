/** Host-ear sequence, taken from the live flow in index.vue / useGameFlow / JackboxScoreBoard. */

export type MusicBed = 'lobby' | 'intense' | 'off'
export type EndingMode = 'timer' | 'all-in'

export interface SlotChoice {
  id: string
  label: string
}

export interface TimelineBeat {
  id: string
  chapter: string
  title: string
  detail: string
  music: MusicBed
  slot?: string
  slotChoices?: SlotChoice[]
  /** Silent hold in the real game. Play match skips it when "skip waits" is on. */
  gapMs?: number
  duckMs?: number
  sting?: 'join' | 'countdown' | 'game-start' | 'question' | 'reveal' | 'reveal-drop' | 'points' | 'applause' | 'fanfare' | 'hurry' | 'all-ready'
  /** Fixed music cue. By default the looping bed pauses. Set cueOverBed to keep it underneath. */
  cueSrc?: string
  cueOverBed?: boolean
  ending?: EndingMode
  /** Recorded, but the current game never calls it. Kept out of Play match. */
  aside?: boolean
}

export const MUSIC_SRC: Record<Exclude<MusicBed, 'off'>, string> = {
  lobby: '/audio/music/Campus Spy Shuffle.mp3',
  intense: '/audio/music/Campus Cipher Sprint.mp3',
}

export const MUSIC_VOLUME: Record<Exclude<MusicBed, 'off'>, number> = {
  lobby: 0.32,
  intense: 0.4,
}

/** What the game actually draws from when the studio manifest has no extras. */
export const LEGACY_POOLS: Record<string, string[]> = {
  lobby_onjoin: [
    '/audio/voice/lobby/LOBBY_ONJOIN1.mp3',
    '/audio/voice/lobby/LOBBY_ONJOIN2.mp3',
    '/audio/voice/lobby/LOBBY_ONJOIN3.mp3',
  ],
  lobby_random: [
    '/audio/voice/lobby/LOBBY_RANDOM.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM2.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM3.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM4.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM5.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM6.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM7.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM8.mp3',
    '/audio/voice/lobby/LOBBY_RANDOM9.mp3',
  ],
  intro_abstract: ['/audio/voice/intro/Intro_GameAbstract_p1.mp3'],
  intro_howto: ['/audio/voice/intro/Intro_HowToPlay_p2.mp3'],
  intro_letsstart: ['/audio/voice/intro/Intro_LetsStart_p3.mp3'],
  start_game: ['start_game_1.mp3', 'start_game_2.mp3'],
  countdown_go: ['countdown_go_1.mp3', 'countdown_go_2.mp3'],
  round1_intro: ['round1_intro.mp3'],
  round2_intro: ['round2_intro.mp3'],
  round3_intro: ['round3_intro.mp3'],
  question_slider: ['question_start_slider.mp3', 'question_start_1.mp3', 'question_start4.mp3'],
  question_choice: ['question_start_choice.mp3', 'question_start2.mp3', 'question_start5.mp3'],
  question_ordering: ['question_start_ordering.mp3', 'question_start_3.mp3', 'question_start_6.mp3'],
  question_general: ['question_start_1.mp3', 'question_start4.mp3', 'question_start5.mp3'],
  timer_hurry: ['timer_hurry_1.mp3', 'timer_hurry_2.mp3', 'timer_hurry_3.mp3', 'timer_hurry_4.mp3'],
  all_in: ['all_in_1.mp3', 'all_in_2.mp3', 'all_in_3.mp3'],
  times_up: ['times_up_1.mp3', 'times_up_2.mp3', 'times_up_3.mp3'],
  reveal_suspense: [
    'reveal_suspense_1.mp3',
    'reveal_suspense_2.mp3',
    'reveal_suspense_3.mp3',
    'reveal_suspense_4.mp3',
    'reveal_suspense_5.mp3',
  ],
  reaction_bullseye: ['reaction_bullseye_1.mp3', 'reaction_bullseye_2.mp3', 'reaction_bullseye_3.mp3'],
  reaction_close: ['reaction_close_1.mp3', 'reaction_close_2.mp3'],
  reaction_miss: ['reaction_miss_1.mp3', 'reaction_miss_2.mp3', 'reaction_miss_3.mp3', 'reaction_miss_4.mp3'],
  reaction_spread: ['reaction_spread_1.mp3', 'reaction_spread_2.mp3'],
  reaction_general: ['reaction_general_1.mp3', 'reaction_general_2.mp3', 'reaction_general_3.mp3'],
  leaderboard_enter: ['leaderboard_enter_1.mp3', 'leaderboard_enter_2.mp3', 'leaderboard_enter_3.mp3'],
  leaderboard_new_leader: ['leaderboard_new_leader_1.mp3', 'leaderboard_new_leader_2.mp3'],
  leaderboard_standing: [
    'leaderboard_leader_1.mp3',
    'leaderboard_leader_2.mp3',
    'leaderboard_trailing_1.mp3',
    'leaderboard_trailing_2.mp3',
  ],
  leaderboard_next_round: ['leaderboard_next_round_1.mp3', 'leaderboard_next_round_2.mp3'],
  survey_intro: ['survey_intro_1.mp3'],
  survey_waiting: ['survey_waiting_1.mp3'],
  survey_done: ['survey_done_1.mp3'],
  winner_suspense: ['winner_suspense_1.mp3'],
  winner_shout: ['winner_shout_1.mp3', 'winner_shout_2.mp3', 'winner_shout_3.mp3'],
  winner_to_scoreboard: ['winner_to_scoreboard_1.mp3', 'winner_to_scoreboard_2.mp3'],
  game_goodbye: ['game_goodbye_1.mp3'],
}

const REACTIONS: SlotChoice[] = [
  { id: 'reaction_general', label: 'general' },
  { id: 'reaction_bullseye', label: 'bullseye' },
  { id: 'reaction_close', label: 'close' },
  { id: 'reaction_miss', label: 'miss' },
  { id: 'reaction_spread', label: 'spread' },
]

const LEADER_COMMENT: SlotChoice[] = [
  { id: 'leaderboard_standing', label: 'same leader' },
  { id: 'leaderboard_new_leader', label: 'new leader' },
]

function beat(partial: TimelineBeat): TimelineBeat {
  return partial
}

function question(round: 1 | 2 | 3, index: number, slot: string, reaction: string): TimelineBeat[] {
  const chapter = `Round ${round}`
  const tag = `r${round}q${index}`
  return [
    beat({
      id: `${tag}-card`,
      chapter,
      title: `Q${index} card`,
      detail: 'Question card sting, then a 4s hold. Intense bed ducks for 4.5s. No narrator yet.',
      music: 'intense',
      sting: 'question',
      duckMs: 4500,
      gapMs: 4000,
    }),
    beat({
      id: `${tag}-voice`,
      chapter,
      title: `Q${index} narrator`,
      detail: 'Host line as the question opens. Starts after the card hold.',
      music: 'intense',
      slot,
    }),
    beat({
      id: `${tag}-wait`,
      chapter,
      title: `Q${index} timer`,
      detail: 'About 25s of answers until the 5-second hurry. Skipped when waits are off.',
      music: 'intense',
      gapMs: 25000,
      ending: 'timer',
    }),
    beat({
      id: `${tag}-hurry`,
      chapter,
      title: `Q${index} hurry`,
      detail: 'Plays only if the timer hits 5s and the host is not already talking.',
      music: 'intense',
      slot: 'timer_hurry',
      sting: 'hurry',
      ending: 'timer',
    }),
    beat({
      id: `${tag}-timesup`,
      chapter,
      title: `Q${index} time's up`,
      detail: 'Plays when the timer hits 0, unless a line is already going.',
      music: 'intense',
      slot: 'times_up',
      ending: 'timer',
    }),
    beat({
      id: `${tag}-allin`,
      chapter,
      title: `Q${index} all in`,
      detail: 'Replaces hurry and time\'s up when everyone answers early.',
      music: 'intense',
      slot: 'all_in',
      sting: 'all-ready',
      ending: 'all-in',
    }),
    beat({
      id: `${tag}-reveal`,
      chapter,
      title: `Q${index} reveal`,
      detail: round === 1
        ? 'Lobby bed, ducked. After the host line, the 4s theatrical drop plays while the real percent falls onto its mark.'
        : 'Lobby bed, ducked. Suspense sting with the line, then the reveal hit.',
      music: 'lobby',
      slot: 'reveal_suspense',
      sting: round === 1 ? 'reveal-drop' : 'reveal',
      duckMs: 45000,
    }),
    beat({
      id: `${tag}-points`,
      chapter,
      title: `Q${index} points`,
      detail: 'Points pop, then applause 1.6s later. The reaction line follows.',
      music: 'lobby',
      sting: 'points',
    }),
    beat({
      id: `${tag}-reaction`,
      chapter,
      title: `Q${index} reaction`,
      detail: 'Default family is the typical one for this round. Switch it to hear the others.',
      music: 'lobby',
      slot: reaction,
      slotChoices: REACTIONS,
    }),
  ]
}

function scoreboard(round: 1 | 2 | 3, last: boolean): TimelineBeat[] {
  const chapter = `Round ${round}`
  const tag = `r${round}-board`
  const rows: TimelineBeat[] = [
    beat({
      id: `${tag}-enter`,
      chapter,
      title: 'Scoreboard enter',
      detail: 'Narrator starts. Players pop in 6s later.',
      music: 'lobby',
      slot: 'leaderboard_enter',
    }),
    beat({
      id: `${tag}-hold-in`,
      chapter,
      title: 'Players appear',
      detail: '6s hold from the start of the enter line. Skipped when waits are off.',
      music: 'lobby',
      gapMs: 6000,
    }),
    beat({
      id: `${tag}-comment`,
      chapter,
      title: 'Scoreboard comment',
      detail: 'Same-leader line, or switch to the new-leader pool.',
      music: 'lobby',
      slot: 'leaderboard_standing',
      slotChoices: LEADER_COMMENT,
    }),
    beat({
      id: `${tag}-hold-out`,
      chapter,
      title: 'Scoreboard hold',
      detail: '15s after the players are up, then the next-round line. Skipped when waits are off.',
      music: 'lobby',
      gapMs: 15000,
    }),
  ]
  if (!last) {
    rows.push(beat({
      id: `${tag}-next`,
      chapter,
      title: 'Next round',
      detail: 'Skipped after the final round. The survey comes instead.',
      music: 'lobby',
      slot: 'leaderboard_next_round',
    }))
  }
  return rows
}

export const MATCH_BEATS: TimelineBeat[] = [
  beat({
    id: 'lobby-join',
    chapter: 'Lobby',
    title: 'Player joins',
    detail: 'Lobby bed. Join sting, then this line about 0.45s later.',
    music: 'lobby',
    slot: 'lobby_onjoin',
    sting: 'join',
  }),
  beat({
    id: 'lobby-wait',
    chapter: 'Lobby',
    title: 'Banter wait',
    detail: 'Random host line every 18–30s. This stand-in is 18s, skipped when waits are off.',
    music: 'lobby',
    gapMs: 18000,
  }),
  beat({
    id: 'lobby-random',
    chapter: 'Lobby',
    title: 'Lobby banter',
    detail: 'One idle line while people are still joining.',
    music: 'lobby',
    slot: 'lobby_random',
  }),
  beat({
    id: 'intro-abstract',
    chapter: 'Intro',
    title: 'What the game is',
    detail: 'First intro part. Lobby bed stays on until the first question.',
    music: 'lobby',
    slot: 'intro_abstract',
  }),
  beat({
    id: 'intro-breath-1',
    chapter: 'Intro',
    title: 'Intro breath',
    detail: 'Take 4, 3s playful spy-funk whoosh into “how to play”. Lobby bed ducks under it.',
    music: 'lobby',
    cueSrc: '/audio/music/intro-breath-take4.mp3',
    cueOverBed: true,
    duckMs: 3000,
  }),
  beat({
    id: 'intro-howto',
    chapter: 'Intro',
    title: 'How to play',
    detail: 'Second intro part.',
    music: 'lobby',
    slot: 'intro_howto',
  }),
  beat({
    id: 'intro-breath-2',
    chapter: 'Intro',
    title: 'Intro breath',
    detail: 'Same take, into “let’s start”.',
    music: 'lobby',
    cueSrc: '/audio/music/intro-breath-take4.mp3',
    cueOverBed: true,
    duckMs: 3000,
  }),
  beat({
    id: 'intro-lets',
    chapter: 'Intro',
    title: 'Let\'s start',
    detail: 'Third intro part.',
    music: 'lobby',
    slot: 'intro_letsstart',
  }),
  beat({
    id: 'intro-breath-3',
    chapter: 'Intro',
    title: 'Intro breath',
    detail: 'Same take, into the countdown.',
    music: 'lobby',
    cueSrc: '/audio/music/intro-breath-take4.mp3',
    cueOverBed: true,
    duckMs: 3000,
  }),
  beat({
    id: 'countdown',
    chapter: 'Intro',
    title: '3-2-1-GO',
    detail: 'Take 3, 6s energetic countdown. Lobby bed pauses. Narrator still starts with the count, and the round intro waits until that line ends.',
    music: 'lobby',
    slot: 'countdown_go',
    cueSrc: '/audio/music/countdown-take3.mp3',
  }),
  beat({
    id: 'r1-intro',
    chapter: 'Round 1',
    title: 'Round intro',
    detail: 'Slider round. Lobby bed ducks for 4s under the game-start sting and this line.',
    music: 'lobby',
    slot: 'round1_intro',
    sting: 'game-start',
    duckMs: 4000,
  }),
  ...question(1, 1, 'question_slider', 'reaction_general'),
  ...question(1, 2, 'question_slider', 'reaction_general'),
  ...question(1, 3, 'question_slider', 'reaction_general'),
  ...question(1, 4, 'question_slider', 'reaction_general'),
  ...scoreboard(1, false),
  beat({
    id: 'r2-intro',
    chapter: 'Round 2',
    title: 'Round intro',
    detail: 'Higher/lower round. Same duck and sting as round 1.',
    music: 'lobby',
    slot: 'round2_intro',
    sting: 'game-start',
    duckMs: 4000,
  }),
  ...question(2, 1, 'question_choice', 'reaction_spread'),
  ...question(2, 2, 'question_choice', 'reaction_spread'),
  ...scoreboard(2, false),
  beat({
    id: 'r3-intro',
    chapter: 'Round 3',
    title: 'Round intro',
    detail: 'Ordering round. Last round, so the scoreboard will not call the next round.',
    music: 'lobby',
    slot: 'round3_intro',
    sting: 'game-start',
    duckMs: 4000,
  }),
  ...question(3, 1, 'question_ordering', 'reaction_close'),
  ...scoreboard(3, true),
  beat({
    id: 'survey-intro',
    chapter: 'Survey',
    title: 'Survey intro',
    detail: 'Starts as soon as the survey scene opens. Lobby bed.',
    music: 'lobby',
    slot: 'survey_intro',
  }),
  beat({
    id: 'survey-done',
    chapter: 'Survey',
    title: 'Survey done',
    detail: 'Host closes the survey. Applause, then this line, then the winner.',
    music: 'lobby',
    slot: 'survey_done',
    sting: 'applause',
  }),
  beat({
    id: 'winner-shout',
    chapter: 'Winner',
    title: 'Winner shout',
    detail: 'Fanfare plus the shout. Spotlight stays at least 7s and until the line ends.',
    music: 'lobby',
    slot: 'winner_shout',
    sting: 'fanfare',
    gapMs: 7000,
  }),
  beat({
    id: 'winner-board',
    chapter: 'Winner',
    title: 'To the scoreboard',
    detail: 'After the spotlight.',
    music: 'lobby',
    slot: 'winner_to_scoreboard',
  }),
  beat({
    id: 'goodbye',
    chapter: 'Winner',
    title: 'Goodbye',
    detail: 'Only when the host opens the menu. Included so the line can be checked in place.',
    music: 'lobby',
    slot: 'game_goodbye',
  }),
  beat({
    id: 'aside-start',
    chapter: 'Not in the live flow',
    title: 'Start game',
    detail: 'Slot exists. The match never calls it. Play match skips this chapter.',
    music: 'off',
    slot: 'start_game',
    aside: true,
  }),
  beat({
    id: 'aside-survey-wait',
    chapter: 'Not in the live flow',
    title: 'Survey waiting',
    detail: 'Recorded, not wired into the survey scene.',
    music: 'off',
    slot: 'survey_waiting',
    aside: true,
  }),
  beat({
    id: 'aside-winner-suspense',
    chapter: 'Not in the live flow',
    title: 'Winner suspense',
    detail: 'Recorded. The winner screen uses the shout, not this line.',
    music: 'off',
    slot: 'winner_suspense',
    aside: true,
  }),
]

export const MATCH_CHAPTERS = [...new Set(MATCH_BEATS.map((item) => item.chapter))]
