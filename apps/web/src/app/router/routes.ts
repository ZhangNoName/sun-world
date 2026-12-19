import { SITE_URL } from '@/shared/config'
import { lazy } from 'react'
import type { AppRouteObject } from '@/modules/types'

const PrivacyPolicyPage = lazy(
  () => import('@/pages/privacy/PrivacyPolicyPage')
)
const NotFound = lazy(() => import('@/router/NotFound'))
export const routes: AppRouteObject[] = [
  {
    path: '/privacy',
    Component: PrivacyPolicyPage,
    meta: {
      title: '隐私政策 - Sun World',
      description: 'Sun World Google 登录基础身份资料的使用与删除说明。',
      canonical: `${SITE_URL}/privacy`,
    },
  },
  {
    path: '*',
    id: 'not-found',
    Component: NotFound,
    meta: { title: '页面未找到 - Sun World', noIndex: true },
  },
]
