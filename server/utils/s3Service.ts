import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import fs from 'node:fs';
import path from 'node:path';

const S3_ENDPOINT = process.env.S3_ENDPOINT || 'https://s3.twcstorage.ru';
const S3_REGION = process.env.S3_REGION || 'ru-1';
const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY_ID || 'K06OYWWEVB8FLY4K5228';
const S3_SECRET_KEY = process.env.S3_SECRET_ACCESS_KEY || 'NZhqjGSYHPNDlZ71qXFZEURbwGZBK3PWXmfqrCSs';
const S3_BUCKET = process.env.S3_BUCKET || 'hsespionage-data';

const s3Client = new S3Client({
  endpoint: S3_ENDPOINT,
  region: S3_REGION,
  credentials: {
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
  },
  forcePathStyle: true,
});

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
  gender?: string;               // "male", "female", "other", "prefer_not"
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
  total_players?: number;
  completed_surveys_count?: number;
  cta_clicks_count?: number;
  size_bytes: number;
  source: 'local' | 's3' | 'both';
  updated_at: string;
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
      let endMeta: Partial<SessionEndRecord> = {};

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

  // 2. Query S3
  try {
    const { ListObjectsV2Command } = await import('@aws-sdk/client-s3');
    const s3Res = await s3Client.send(new ListObjectsV2Command({
      Bucket: S3_BUCKET,
      Prefix: 'sessions/',
    }));

    if (s3Res.Contents) {
      for (const obj of s3Res.Contents) {
        if (!obj.Key || !obj.Key.endsWith('.jsonl')) continue;
        const filename = path.basename(obj.Key);
        const existing = fileMap.get(filename);

        if (existing) {
          existing.source = 'both';
        } else {
          fileMap.set(filename, {
            filename,
            room_code: filename.split('_')[1] || '',
            condition: filename.includes('control') ? 'control' : 'treatment',
            size_bytes: obj.Size || 0,
            source: 's3',
            updated_at: obj.LastModified?.toISOString() || new Date().toISOString(),
          });
        }
      }
    }
  } catch (s3Err) {
    console.warn('[S3Service] Could not list S3 bucket:', s3Err);
  }

  return Array.from(fileMap.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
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

  // Fallback to S3
  try {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const s3Res = await s3Client.send(new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: `sessions/${safeFilename}`,
    }));

    if (s3Res.Body) {
      const byteArray = await s3Res.Body.transformToByteArray();
      return {
        content: Buffer.from(byteArray),
        contentType: 'application/x-ndjson',
      };
    }
  } catch (err) {
    console.error(`[S3Service] Failed to fetch ${safeFilename} from S3:`, err);
  }

  return null;
}
