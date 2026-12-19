import { lazy } from 'react'

import { SITE_URL } from '@/shared/config'
import type { AppModule } from '../types'

const MapTiles = lazy(() => import('./tiles/GameTilesPage'))

export const toolsModule: AppModule = {
  id: 'tools',
  name: '工具箱',
  version: '1',
  nav: [{ label: 'navigation.tools', path: '/tools', icon: 'box' }],
  routes: [
    {
      path: '/tools',
      Component: lazy(() => import('./tools.page')),
      meta: { title: '工具箱 - Sun World' },
    },
    {
      path: '/tools/map-tiles',
      Component: MapTiles,
      meta: { title: '地图切图 - Sun World' },
    },
    {
      path: '/game_tiles',
      Component: MapTiles,
      meta: {
        title: '地图切图 - Sun World',
        canonical: `${SITE_URL}/tools/map-tiles`,
      },
    },
    {
      path: '/tools/metaphysics',
      Component: lazy(() => import('@/pages/tools/MetaphysicsPage')),
      meta: { title: '命运 · 观象 - Sun World' },
    },
    {
      path: '/keep',
      Component: lazy(() => import('@/pages/keep/keep')),
      meta: { title: 'TCX 生成器 - Sun World', noIndex: true },
    },
  ],
}
