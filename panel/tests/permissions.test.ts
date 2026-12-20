import { describe, expect, it } from 'vitest'
import {
  canSite,
  containerSiteDomain,
  filterBySite,
  normalizeSitePerms,
  visibleSites,
  type Principal
} from '../server/utils/permissions'

const owner: Principal = { uid: 'owner', email: 'o@x.io', role: 'owner', sites: {} }
const admin: Principal = { uid: 'a1', email: 'a@x.io', role: 'admin', sites: {} }
const user: Principal = {
  uid: 'u1',
  email: 'u@x.io',
  role: 'user',
  sites: { 'shop.com': ['view', 'deploy'], 'blog.com': ['view', 'database'] }
}

describe('normalizeSitePerms', () => {
  it('keeps known perms, lowercases domains, adds view', () => {
    expect(normalizeSitePerms({ 'Shop.COM': ['deploy', 'bogus'], 'x.io': [] })).toEqual({ 'shop.com': ['view', 'deploy'] })
  })
  it('rejects junk input', () => {
    expect(normalizeSitePerms(null)).toEqual({})
    expect(normalizeSitePerms(['a'])).toEqual({})
    expect(normalizeSitePerms({ '../etc': ['view'] })).toEqual({})
  })
})

describe('canSite', () => {
  it('owner and admin can do everything', () => {
    expect(canSite(owner, 'any.com', 'delete')).toBe(true)
    expect(canSite(admin, 'any.com', 'files')).toBe(true)
  })
  it('user only what was granted, per site', () => {
    expect(canSite(user, 'shop.com', 'deploy')).toBe(true)
    expect(canSite(user, 'SHOP.com', 'view')).toBe(true)
    expect(canSite(user, 'shop.com', 'database')).toBe(false)
    expect(canSite(user, 'blog.com', 'database')).toBe(true)
    expect(canSite(user, 'other.com', 'view')).toBe(false)
    expect(canSite(user, '', 'view')).toBe(false)
  })
})

describe('visibleSites / filterBySite', () => {
  it('admin sees all (null)', () => {
    expect(visibleSites(admin)).toBeNull()
  })
  it('user sees own sites, by permission', () => {
    expect([...visibleSites(user)!].sort()).toEqual(['blog.com', 'shop.com'])
    expect([...visibleSites(user, 'database')!]).toEqual(['blog.com'])
    const rows = [{ d: 'shop.com' }, { d: 'blog.com' }, { d: 'other.com' }, { d: '' }]
    expect(filterBySite(user, rows, (r) => r.d, 'database')).toEqual([{ d: 'blog.com' }])
    expect(filterBySite(owner, rows, (r) => r.d)).toHaveLength(4)
  })
})

describe('containerSiteDomain', () => {
  it('picks the longest matching site prefix', () => {
    const ns = { 'shop.com': 'shop-com', 'shop.com.vn': 'shop-com-vn' }
    expect(containerSiteDomain('dpsite-shop-com-vn-web-blue', ns)).toBe('shop.com.vn')
    expect(containerSiteDomain('dpsite-shop-com-php', ns)).toBe('shop.com')
    expect(containerSiteDomain('dpanel-nginx', ns)).toBeNull()
  })
})
