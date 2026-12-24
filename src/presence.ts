import { activityOf } from './activity.ts'
import { api } from './bridge.ts'
import { get, onChange, placeOf, type State } from './store.ts'

const APP = '1585463531208314892'
const LOGO = 'https://raw.githubusercontent.com/revo667/rcode/main/src-tauri/icons/discord.png'
const SETTLE = 1500
const GAP = 5000

export function startPresence() {
  const started = Date.now()
  let wanted = ''
  let shown = ''
  let last = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const push = async () => {
    timer = undefined
    last = Date.now()
    const sent = wanted
    const activity = sent ? { ...JSON.parse(sent), assets: { large_image: LOGO, large_text: 'rcode' }, timestamps: { start: started }, instance: false } : null
    const ok = await api.discord(APP, activity).catch(() => false)
    shown = ok || !sent ? sent : ''
    if (wanted !== sent) plan()
  }

  const plan = () => {
    timer ??= setTimeout(push, Math.max(SETTLE, last + GAP - Date.now()))
  }

  let seen: State | undefined
  const look = () => {
    const s = get()
    if (!s.ready) return
    const same = seen && (['view', 'presence', 'active', 'draft', 'ide', 'place', 'terminal'] as const).every(k => seen![k] === s[k])
    seen = s
    if (same) return
    const next = s.presence.on ? JSON.stringify(activityOf(s, placeOf(s))) : ''
    if (next === wanted) return
    wanted = next
    plan()
  }

  onChange(look)
  look()
  addEventListener('focus', () => {
    if (wanted && wanted !== shown) plan()
  })
}
