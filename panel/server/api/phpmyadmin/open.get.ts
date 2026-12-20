import { requireAnyDatabasePerm } from '../../utils/db-access'
import { createPmaTicket } from '../../utils/pma'

/** Browser navigation: one-time ticket → phpMyAdmin signon page (same host as the panel). */
export default defineEventHandler((event) => {
  const principal = requireAnyDatabasePerm(event)
  const ticket = createPmaTicket(principal)
  return sendRedirect(event, `/mariadb/dpanel-signon.php?t=${ticket}`, 302)
})
