import { assertPmaCaller, redeemPmaTicket } from '../../utils/pma'

/**
 * Called by the phpmyadmin container only (nginx answers 404 for this path from outside):
 * shared secret header + one-time ticket → MariaDB login for that panel account.
 */
export default defineEventHandler(async (event) => {
  assertPmaCaller(event)
  const body = await readBody<{ ticket?: string }>(event).catch(() => ({}))
  const ticket = String(body?.ticket || '')
  if (!/^[a-f0-9]{64}$/.test(ticket)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid ticket' })
  }
  return await redeemPmaTicket(ticket)
})
