import { startStatsSampler, stopStatsSampler } from '../utils/stats-sampler'

export default defineNitroPlugin((nitroApp) => {
  if (process.platform !== 'linux') return
  startStatsSampler()
  nitroApp.hooks.hook('close', () => stopStatsSampler())
})
