import { S3Client, PutObjectCommand, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import fs from 'node:fs';
import path from 'node:path';

const S3_ENDPOINT = process.env.S3_ENDPOINT || 'https://s3.twcstorage.ru';
const S3_REGION = process.env.S3_REGION || 'ru-1';
const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY_ID || '';
const S3_SECRET_KEY = process.env.S3_SECRET_ACCESS_KEY || '';
const S3_BUCKET = process.env.S3_BUCKET || 'hsespionage-data';
const s3Configured = Boolean(S3_ACCESS_KEY && S3_SECRET_KEY);

if (!s3Configured) {
  console.warn('[S3Service] S3 credentials are not set (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY). Session logs will be stored locally only.');
}

const s3Client = s3Configured
  ? new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION,
      credentials: {
        accessKeyId: S3_ACCESS_KEY,
        secretAccessKey: S3_SECRET_KEY,
      },
      forcePathStyle: true,
    })
  : null;

export interface TelemetryAction {
  type: 'game_action';
  player_id: string;
  round_index: number;
  round_type: string;
  question_id?: string;
  question_text?: string;
  correct_answer?: number | string | number[];
  player_guess?: number | string | number[];
  prediction_error?: number;
  response_time_ms?: number;
  points_awarded?: number;
  timestamp: string;
}

export interface PlayerSurveyData {
  type: 'survey_response';
  player_id: string;
  submitted_at: string;
  duration_ms?: number;
  retrospective_doubt?: number; // 1-5
  belonging_succeed?: number;    // 1-5
  belonging_fit?: number;        // 1-5
  imposter_fear?: number;        // 1-5
  identity_threat?: number;      // 1-5
  ios_overlap?: number;          // 1-7
  intent_to_apply?: number;      // 1-10
  age_category?: string;         // "<15", "15", "16", "17", "18+"
  gender?: string;               // "male", "female"
  cta_clicked?: boolean;
  cta_timestamp?: string;
}

export interface SessionMetadata {
  type: 'session_start';
  room_code: string;
  condition: 'treatment' | 'control';
  preset?: string;
  group_name?: string;
  group_type?: string;
  facilitator?: string;
  notes?: string;
  irb_protocol?: string;
  started_at: string;
  total_players: number;
  players: Array<{
    id: string;
    name: string;
    join_order: number;
    avatar: string;
    final_score: number;
  }>;
}

export interface SessionEndRecord {
  type: 'session_end';
  room_code: string;
  finished_at: string;
  completed_surveys_count: number;
  cta_clicks_count: number;
}

export async function uploadSessionLogToS3(
  roomCode: string,
  sessionStart: SessionMetadata,
  telemetry: TelemetryAction[],
  surveys: PlayerSurveyData[],
  sessionEnd: SessionEndRecord
): Promise<{ success: boolean; key?: string; localPath?: string; error?: string }> {
  try {
    const timestampStr = new Date().toISOString().replace(/[:.]/g, '-');
    const groupSlug = sessionStart.group_name
      ? `_${sessionStart.group_name.replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]/g, '_').slice(0, 20)}`
      : '';
    const filename = `session_${roomCode}_${timestampStr}_${sessionStart.condition}${groupSlug}.jsonl`;
    const s3Key = `sessions/${filename}`;

    // Build JSON Lines content
    const lines: string[] = [];
    lines.push(JSON.stringify(sessionStart));

    for (const action of telemetry) {
      lines.push(JSON.stringify(action));
    }

    for (const survey of surveys) {
      lines.push(JSON.stringify(survey));
    }

    lines.push(JSON.stringify(sessionEnd));
    const jsonlContent = lines.join('\n') + '\n';

    // 1. Local backup
    const localDir = path.resolve(process.cwd(), 'data/sessions');
    try {
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.writeFileSync(path.join(localDir, filename), jsonlContent, 'utf-8');
      console.log(`[S3Service] Saved local backup: ${path.join(localDir, filename)}`);
    } catch (fsErr) {
      console.warn('[S3Service] Failed to write local backup:', fsErr);
    }

    // 2. Upload to S3
    if (!s3Client) {
      return {
        success: true,
        localPath: path.join(localDir, filename),
      };
    }

    const command = new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: s3Key,
      Body: Buffer.from(jsonlContent, 'utf-8'),
      ContentType: 'application/x-ndjson',
    });

    await s3Client.send(command);
    console.log(`[S3Service] Successfully uploaded ${s3Key} to S3 bucket ${S3_BUCKET}`);

    return {
      success: true,
      key: s3Key,
      localPath: path.join(localDir, filename),
    };
  } catch (error: any) {
    console.error('[S3Service] Error uploading session to S3:', error);
    return {
      success: false,
      error: error?.message || String(error),
    };
  }
}

export interface ResearchFileInfo {
  filename: string;
  room_code: string;
  condition: 'treatment' | 'control';
  group_name?: string;
  group_type?: string;
  facilitator?: string;
  irb_protocol?: string;
  started_at?: string;
  finished_at?: string;
  total_players?: number;
  completed_surveys_count?: number;
  cta_clicks_count?: number;
  actions_count?: number;
  size_bytes: number;
  source: 'local' | 's3' | 'both';
  updated_at: string;
  s3_key?: string;
}

export interface ParsedSession {
  filename: string;
  source: 'local' | 's3' | 'both';
  size_bytes: number;
  updated_at: string;
  s3_key?: string;
  start?: SessionMetadata;
  end?: SessionEndRecord;
  actions: TelemetryAction[];
  surveys: PlayerSurveyData[];
  parse_errors: number;
  records: Array<Record<string, unknown>>;
  raw: string;
}

/**
 * Lists all research files available locally and in S3
 */
export async function listResearchFiles(): Promise<ResearchFileInfo[]> {
  const fileMap = new Map<string, ResearchFileInfo>();
  const localDir = path.resolve(process.cwd(), 'data/sessions');

  // 1. Read local files
  if (fs.existsSync(localDir)) {
    const files = fs.readdirSync(localDir).filter(f => f.endsWith('.jsonl'));
    for (const f of files) {
      const fullPath = path.join(localDir, f);
      const stat = fs.statSync(fullPath);
      let meta: Partial<SessionMetadata> = {};

      try {
        const firstLine = fs.readFileSync(fullPath, 'utf-8').split('\n')[0];
        if (firstLine) meta = JSON.parse(firstLine);
      } catch {}

      fileMap.set(f, {
        filename: f,
        room_code: meta.room_code || f.split('_')[1] || '',
        condition: (meta.condition as 'treatment' | 'control') || (f.includes('control') ? 'control' : 'treatment'),
        group_name: meta.group_name,
        group_type: meta.group_type,
        facilitator: meta.facilitator,
        irb_protocol: meta.irb_protocol,
        started_at: meta.started_at,
        total_players: meta.total_players,
        size_bytes: stat.size,
        source: 'local',
        updated_at: stat.mtime.toISOString(),
      });
    }
  }

  // 2. Query S3 (paginated)
  if (!s3Client) {
    return Array.from(fileMap.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  try {
    let token: string | undefined;
    do {
      const s3Res = await s3Client.send(new ListObjectsV2Command({
        Bucket: S3_BUCKET,
        Prefix: 'sessions/',
        ContinuationToken: token,
      }));

      if (s3Res.Contents) {
        for (const obj of s3Res.Contents) {
          if (!obj.Key || !obj.Key.endsWith('.jsonl')) continue;
          const filename = path.basename(obj.Key);
          const existing = fileMap.get(filename);

          if (existing) {
            existing.source = 'both';
            existing.s3_key = obj.Key;
            existing.size_bytes = Math.max(existing.size_bytes, obj.Size || 0);
          } else {
            fileMap.set(filename, {
              filename,
              room_code: filename.split('_')[1] || '',
              condition: filename.includes('control') ? 'control' : 'treatment',
              size_bytes: obj.Size || 0,
              source: 's3',
              updated_at: obj.LastModified?.toISOString() || new Date().toISOString(),
              s3_key: obj.Key,
            });
          }
        }
      }
      token = s3Res.IsTruncated ? s3Res.NextContinuationToken : undefined;
    } while (token);
  } catch (s3Err) {
    console.warn('[S3Service] Could not list S3 bucket:', s3Err);
  }

  return Array.from(fileMap.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function parseJsonlSession(
  filename: string,
  raw: string,
  meta: Pick<ParsedSession, 'source' | 'size_bytes' | 'updated_at' | 's3_key'>,
  includeRaw = true,
): ParsedSession {
  const records: Array<Record<string, unknown>> = [];
  const actions: TelemetryAction[] = [];
  const surveys: PlayerSurveyData[] = [];
  let start: SessionMetadata | undefined;
  let end: SessionEndRecord | undefined;
  let parse_errors = 0;

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as Record<string, unknown>;
      records.push(rec);
      if (rec.type === 'session_start') start = rec as unknown as SessionMetadata;
      else if (rec.type === 'session_end') end = rec as unknown as SessionEndRecord;
      else if (rec.type === 'game_action') actions.push(rec as unknown as TelemetryAction);
      else if (rec.type === 'survey_response') surveys.push(rec as unknown as PlayerSurveyData);
    } catch {
      parse_errors += 1;
    }
  }

  return {
    filename,
    ...meta,
    start,
    end,
    actions,
    surveys,
    parse_errors,
    records,
    raw: includeRaw ? raw : '',
  };
}

async function fetchS3Body(key: string): Promise<string | null> {
  if (!s3Client) return null;
  try {
    const s3Res = await s3Client.send(new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
    }));
    if (!s3Res.Body) return null;
    return await s3Res.Body.transformToString();
  } catch (err) {
    console.error(`[S3Service] Failed to fetch ${key} from S3:`, err);
    return null;
  }
}

let sessionCache: { at: number; sessions: ParsedSession[] } | null = null;
const SESSION_CACHE_MS = 20_000;

export async function getAllParsedSessions(force = false): Promise<ParsedSession[]> {
  if (!force && sessionCache && Date.now() - sessionCache.at < SESSION_CACHE_MS) {
    return sessionCache.sessions;
  }

  const listed = await listResearchFiles();
  const sessions: ParsedSession[] = await Promise.all(listed.map(async (file) => {
    const content = await getResearchFileContent(file.filename);
    if (!content) {
      return {
        filename: file.filename,
        source: file.source,
        size_bytes: file.size_bytes,
        updated_at: file.updated_at,
        s3_key: file.s3_key,
        actions: [],
        surveys: [],
        parse_errors: 1,
        records: [],
        raw: '',
      };
    }
    return parseJsonlSession(file.filename, content.content.toString('utf-8'), {
      source: file.source,
      size_bytes: file.size_bytes,
      updated_at: file.updated_at,
      s3_key: file.s3_key,
    }, false);
  }));

  sessionCache = { at: Date.now(), sessions };
  return sessions;
}

export function fileInfoFromSession(session: ParsedSession): ResearchFileInfo {
  return {
    filename: session.filename,
    room_code: session.start?.room_code || session.filename.split('_')[1] || '',
    condition: session.start?.condition || (session.filename.includes('control') ? 'control' : 'treatment'),
    group_name: session.start?.group_name,
    group_type: session.start?.group_type,
    facilitator: session.start?.facilitator,
    irb_protocol: session.start?.irb_protocol,
    started_at: session.start?.started_at,
    finished_at: session.end?.finished_at,
    total_players: session.start?.total_players,
    completed_surveys_count: session.end?.completed_surveys_count ?? session.surveys.length,
    cta_clicks_count: session.end?.cta_clicks_count ?? session.surveys.filter(s => s.cta_clicked).length,
    actions_count: session.actions.length,
    size_bytes: session.size_bytes,
    source: session.source,
    updated_at: session.updated_at,
    s3_key: session.s3_key,
  };
}

export async function getParsedResearchFile(filename: string): Promise<ParsedSession | null> {
  const safe = path.basename(filename);
  const listed = await listResearchFiles();
  const info = listed.find(f => f.filename === safe);
  const content = await getResearchFileContent(safe);
  if (!content) return null;
  return parseJsonlSession(safe, content.content.toString('utf-8'), {
    source: info?.source || 'local',
    size_bytes: info?.size_bytes || content.content.length,
    updated_at: info?.updated_at || new Date().toISOString(),
    s3_key: info?.s3_key,
  });
}

/**
 * Get file content for download
 */
export async function getResearchFileContent(filename: string): Promise<{ content: Buffer; contentType: string } | null> {
  const safeFilename = path.basename(filename);
  const localPath = path.resolve(process.cwd(), 'data/sessions', safeFilename);

  if (fs.existsSync(localPath)) {
    return {
      content: fs.readFileSync(localPath),
      contentType: 'application/x-ndjson',
    };
  }

  const s3Body = await fetchS3Body(`sessions/${safeFilename}`);
  if (s3Body !== null) {
    return {
      content: Buffer.from(s3Body, 'utf-8'),
      contentType: 'application/x-ndjson',
    };
  }

  return null;
}
