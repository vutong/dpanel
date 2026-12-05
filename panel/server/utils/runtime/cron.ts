/**
 * 5-field cron syntax (UTC), numbers only — same rules as infra/scripts/scheduler.py.
 * Fields: minute hour day-of-month month day-of-week. Items: *, n, a-b, with optional /step, comma lists.
 */
const FIELD_RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7]
]
const FIELD_NAMES = ['minute', 'hour', 'day of month', 'month', 'day of week']

function checkItem(item: string, min: number, max: number): string | null {
  const [range, stepRaw, extra] = item.split('/')
  if (extra !== undefined) return `"${item}" has more than one /`
  if (stepRaw !== undefined) {
    if (!/^\d{1,2}$/.test(stepRaw) || Number(stepRaw) < 1) return `invalid step in "${item}"`
  }
  if (range === '*') return null
  const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(range || '')
  if (!m) return `"${item}" is not a number, range or *`
  const a = Number(m[1])
  const b = m[2] !== undefined ? Number(m[2]) : a
  if (a < min || a > max || b < min || b > max) return `"${item}" is outside ${min}-${max}`
  if (b < a) return `"${item}" range is reversed`
  if (stepRaw !== undefined && m[2] === undefined) return `"${item}": step needs * or a range`
  return null
}

/** Returns null when valid, otherwise a short message. */
export function validateCronSchedule(raw: string): string | null {
  const expr = raw.trim()
  if (!expr) return 'Schedule is empty'
  if (expr.length > 120) return 'Schedule is too long'
  const fields = expr.split(/\s+/)
  if (fields.length !== 5) return 'Schedule must have 5 fields (minute hour day month weekday)'
  for (let i = 0; i < 5; i++) {
    const [min, max] = FIELD_RANGES[i]!
    for (const item of fields[i]!.split(',')) {
      if (!item) return `Empty item in ${FIELD_NAMES[i]}`
      const err = checkItem(item, min, max)
      if (err) return `${FIELD_NAMES[i]}: ${err}`
    }
  }
  return null
}
