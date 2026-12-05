import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { assertSiteHasContainers, normalizeSiteDomain } from './sites'
import { siteOpLogPath, stackRoot, type SiteLogKind } from './stack'
import { activeContainers } from './runtime/info'

const execFileAsync = promisify(execFile)

/** Clear an op log, or the Docker logs of every container of the active release. */
export async function clearSiteLog(domain: string, op: SiteLogKind) {
  const normalized = normalizeSiteDomain(domain)

  if (op === 'container') {
    await assertSiteHasContainers(normalized)
    const containers = await activeContainers(normalized)
    if (!containers.length) {
      throw createError({ statusCode: 404, statusMessage: 'No running release — Deploy first' })
    }
    let cleared = 0
    for (const { container } of containers) {
      try {
        const { stdout } = await execFileAsync('docker', ['inspect', '--format', '{{.LogPath}}', container], {
          timeout: 15_000,
          maxBuffer: 1024 * 1024
        })
        const logpath = stdout.trim()
        if (!logpath) continue
        await writeFile(logpath, '', 'utf8')
        cleared += 1
      } catch {
        /* container gone (stopped release) — nothing to clear */
      }
    }
    return { ok: true as const, domain: normalized, op, cleared: 'docker' as const, containers: cleared }
  }

  const path = siteOpLogPath(normalized, op)
  await writeFile(path, '', 'utf8')
  return { ok: true as const, domain: normalized, op, path: path.replace(`${stackRoot()}/`, '') }
}
