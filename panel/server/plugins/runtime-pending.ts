/**
 * Panel start: a deploy request that was queued while another op ran is stored on disk
 * (data/panel/site-runtime/<slug>/pending.json). Resume those after the server is up.
 */
import { resumePendingDeploys } from '../utils/runtime/deploy'

const START_DELAY_MS = 15_000

export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV !== 'production' && process.env.DPANEL_RESUME_DEPLOYS !== '1') return
  const timer = setTimeout(() => {
    resumePendingDeploys().catch((e: unknown) => {
      console.error('[dpanel] resume pending deploys failed:', e instanceof Error ? e.message : 'unknown error')
    })
  }, START_DELAY_MS)
  timer.unref?.()
})
