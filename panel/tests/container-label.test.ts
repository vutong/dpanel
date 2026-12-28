import { describe, expect, it } from 'vitest'
import { containerLabels } from '../server/utils/container-label'

const ns = { 'shop.com': 'shop-com', 'shop.com.vn': 'shop-com-vn', 'a-very-long-domain.example.com': 'a-very-long-1a2b3c' }
const labels = (names: string[], project?: string) => [...containerLabels(names, ns, project).values()]

describe('containerLabels', () => {
  it('names a site with one service by its domain only', () => {
    expect(labels(['dpsite-shop-com-app-blue', 'dpsite-shop-com-vn-php', 'dpsite-a-very-long-1a2b3c-app-green'])).toEqual([
      'shop.com',
      'shop.com.vn',
      'a-very-long-domain.example.com'
    ])
  })

  it('adds the service when the site runs several', () => {
    expect(labels(['dpsite-shop-com-web-blue', 'dpsite-shop-com-web-api-blue', 'dpsite-shop-com-vn-php'])).toEqual([
      'shop.com · web',
      'shop.com · web-api',
      'shop.com.vn'
    ])
  })

  it('counts blue and green of one service as one', () => {
    expect(labels(['dpsite-shop-com-app-blue', 'dpsite-shop-com-app-green'])).toEqual(['shop.com', 'shop.com'])
  })

  it('names the stack services, also under another project name', () => {
    expect(labels(['dpanel-nuxt', 'dpanel-cache-collector', 'dpanel-host-task-12-34'])).toEqual([
      'Control panel',
      'Background collector',
      'Host task'
    ])
    expect(labels(['box-pma'], 'box')).toEqual(['phpMyAdmin'])
  })

  it('leaves unknown containers alone', () => {
    expect(labels(['myapp-nginx', 'dpsite-deleted-com-php'])).toEqual(['myapp-nginx', 'dpsite-deleted-com-php'])
  })
})
