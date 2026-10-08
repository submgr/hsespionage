import { assertResearchAccess } from '../../utils/researchAuth'
import { buildAiContextExport } from '../../utils/aiContextExport'

function parseSessionsParam(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean)
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean)
  }
  return []
}

export default defineEventHandler(async (event) => {
  assertResearchAccess(event)

  const query = getQuery(event)
  const body = await readBody<{
    format?: string
    includeQuestionBank?: boolean | string | number
    sessions?: string[] | string
  }>(event).catch(() => ({}))

  const format = String(body?.format || query.format || 'json')
  const includeQuestionBank = String(
    body?.includeQuestionBank ?? query.includeQuestionBank ?? '1',
  ) !== '0'
  const sessionFilenames = [
    ...parseSessionsParam(body?.sessions),
    ...parseSessionsParam(query.sessions),
  ]

  const payload = await buildAiContextExport({ includeQuestionBank, sessionFilenames })

  if (format === 'download') {
    const name = `hsejackbox_ai_context_${new Date().toISOString().slice(0, 10)}.json`
    setResponseHeaders(event, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
    })
    return JSON.stringify(payload, null, 2)
  }

  return {
    success: true,
    context: payload,
  }
})
