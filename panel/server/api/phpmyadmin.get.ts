import { requireAnyDatabasePerm } from '../utils/db-access'

/** Link for "Open phpMyAdmin" — signs in through the panel (see utils/pma.ts). */
export default defineEventHandler((event) => {
  requireAnyDatabasePerm(event)
  return { url: '/api/phpmyadmin/open' }
})
