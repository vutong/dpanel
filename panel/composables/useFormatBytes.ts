export function formatBytes(bytes: number | null | undefined, digits = 1): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const val = bytes / 1024 ** i
  return `${val.toFixed(i === 0 ? 0 : digits)} ${units[i]}`
}

/** Same number as formatBytes with the exact unit name (GiB = 1024³), for figures compared with hardware specs. */
export function formatBinaryBytes(bytes: number | null | undefined, digits = 1): string {
  return formatBytes(bytes, digits).replace(/ ([KMGT])B$/, ' $1iB')
}

/** Units of disk makers: 1 TB = 1000⁴ bytes. */
export function formatDecimalBytes(bytes: number): string {
  const tb = bytes >= 999.5e9
  const val = bytes / (tb ? 1e12 : 1e9)
  return `${Number(val.toFixed(tb || val < 10 ? 1 : 0))} ${tb ? 'TB' : 'GB'}`
}
