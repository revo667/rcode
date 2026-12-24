import { AGENTS, type AgentId } from './agents/types.ts'

export interface Limit {
  label: string
  used: number
  resets?: number
  note?: string
}

export interface AgentUsage {
  plan?: string
  limits: Limit[]
}

const clamp = (v: number) => Math.min(1, Math.max(0, v))
const time = (v: unknown) => {
  const at = typeof v === 'number' ? v * 1000 : typeof v === 'string' && v ? Date.parse(v) : NaN
  return Number.isFinite(at) ? at : undefined
}

const span = (minutes?: number | null) => {
  if (!minutes) return 'Limit'
  if (minutes === 10080) return 'Weekly'
  if (minutes >= 1440) return `${Math.round(minutes / 1440)}-day`
  if (minutes >= 60) return `${Math.round(minutes / 60)}-hour`
  return `${minutes}-minute`
}

const CLAUDE: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'Weekly',
  seven_day_opus: 'Weekly, Opus',
  seven_day_sonnet: 'Weekly, Sonnet',
}

const READERS: Record<AgentId, (raw: any) => AgentUsage> = {
  claude: raw => ({
    plan: raw.subscription_type ?? undefined,
    limits: Object.entries(CLAUDE).flatMap(([key, label]) => {
      const w = raw.rate_limits?.[key]
      const used = w?.utilization_precise ?? w?.utilization
      return typeof used === 'number' ? [{ label, used: clamp(used / 100), resets: time(w.resets_at) }] : []
    }),
  }),
  codex: raw => {
    const buckets: any[] = raw.rateLimitsByLimitId ? Object.values(raw.rateLimitsByLimitId) : [raw.rateLimits]
    return {
      plan: raw.rateLimits?.planType ?? undefined,
      limits: buckets.filter(Boolean).flatMap(b =>
        [b.primary, b.secondary].filter(Boolean).map((w: any) => ({
          label: buckets.length > 1 && b.limitName ? `${b.limitName}, ${span(w.windowDurationMins).toLowerCase()}` : span(w.windowDurationMins),
          used: clamp(w.usedPercent / 100),
          resets: time(w.resetsAt),
        })),
      ),
    }
  },
  antigravity: raw => ({
    limits: (raw.command?.data?.groups ?? []).flatMap((g: any) =>
      [...(g.buckets ?? [])].reverse().flatMap((b: any) =>
        typeof b.remaining_fraction === 'number'
          ? [
              {
                label: `${g.name.replace(/ models$/i, '')}, ${b.window === '5h' ? '5-hour' : b.window === 'weekly' ? 'weekly' : b.window}`,
                used: clamp(1 - b.remaining_fraction),
                resets: time(b.reset_time),
              },
            ]
          : [],
      ),
    ),
  }),
  copilot: raw => {
    const q = raw.quotaSnapshots?.premium_interactions
    if (!q || q.isUnlimitedEntitlement) return { limits: [] }
    return {
      limits: [
        {
          label: 'Monthly requests',
          used: clamp(1 - q.remainingPercentage / 100),
          resets: time(q.resetDate),
          note: q.entitlementRequests ? `${q.usedRequests} / ${q.entitlementRequests}` : undefined,
        },
      ],
    }
  },
}

export const readUsage = (agent: AgentId, raw: unknown): AgentUsage => READERS[agent](raw ?? {})

export function resetsIn(at: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((at - now) / 60000))
  if (minutes < 1) return 'Resetting now'
  if (minutes < 60) return `Resets in ${minutes} min`
  if (minutes < 1440) return `Resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`
  const date = new Date(at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  return `Resets ${date}`
}

export function usageError(agent: AgentId, error: string) {
  const { name, login } = AGENTS.find(a => a.id === agent)!
  if (/auth|login|sign|giriş/i.test(error)) return `${name} isn't logged in. In a terminal: ${login}`
  return `Couldn't load usage: ${error}`
}
