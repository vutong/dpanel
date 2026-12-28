import { describe, expect, it } from 'vitest'
import { containerLabel } from '../server/utils/container-label'

const ns = { 'shop.com': 'shop-com', 'shop.com.vn': 'shop-com-vn', 'a-very-long-domain.example.com': 'a-very-long-1a2b3c' }

describe('containerLabel', () => {
  it('names sites by domain and service', () => {
    expect(containerLabel('dpsite-shop-com-app-blue', ns)).toBe('shop.com · app')
    expect(containerLabel('dpsite-shop-com-vn-web-api-green', ns)).toBe('shop.com.vn · web-api')
    expect(containerLabel('dpsite-shop-com-php', ns)).toBe('shop.com · PHP')
    expect(containerLabel('dpsite-a-very-long-1a2b3c-app-green', ns)).toBe('a-very-long-domain.example.com · app')
  })

  it('names the stack services, also under another project name', () => {
    expect(containerLabel('dpanel-nuxt', ns)).toBe('Control panel (dpanel)')
    expect(containerLabel('dpanel-cache-collector', ns)).toBe('Background collector')
    expect(containerLabel('box-pma', ns, 'box')).toBe('phpMyAdmin')
    expect(containerLabel('dpanel-host-task-12-34', ns)).toBe('Host task (temporary)')
  })

  it('leaves unknown containers alone', () => {
    expect(containerLabel('myapp-nginx', ns)).toBe('myapp-nginx')
    expect(containerLabel('dpsite-deleted-com-php', ns)).toBe('dpsite-deleted-com-php')
  })
})
