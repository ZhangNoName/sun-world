import { useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router'

import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'

import { fetchAdminLogs } from '../api'
import type { AdminLogEvent } from '../types'
import { useManageCopy } from '../manageCopy'
import { ManageDataPage } from '../components/ManageDataPage'
import type { ManageColumn } from '../components/ManageTypes'

export default function ManageLogsDataPage() {
  const copy = useManageCopy()
  const location = useLocation()
  // Keep the same table for its own URL updates. A menu click or history
  // navigation must read the destination's filters even on this same route.
  const tableKey = location.state?.auditTableKey ?? location.key
  const [params, setParams] = useSearchParams()
  const requestId = params.get('request_id')?.trim() ?? ''
  const columns = useMemo<Array<ManageColumn<AdminLogEvent>>>(
    () => [
      { key: 'timestamp', title: copy.logs.time, type: 'date' },
      {
        key: 'severity',
        title: copy.logs.severity,
        type: 'dict',
        dictCode: 'audit_severity',
        search: { label: copy.logs.severity, type: 'dict' },
      },
      {
        key: 'event_type',
        title: copy.logs.eventType,
        search: {
          label: copy.logs.eventType,
          placeholder: copy.logs.eventPlaceholder,
        },
      },
      {
        key: 'method',
        title: copy.logs.method,
        formatter: (value) =>
          value == null || value === '' ? '—' : String(value),
      },
      {
        key: 'route',
        title: copy.logs.route,
        formatter: (value) =>
          value == null || value === '' ? '—' : String(value),
      },
      { key: 'status_code', title: copy.logs.status, type: 'number' },
      {
        key: 'duration_ms',
        title: copy.logs.duration,
        formatter: (value) => (value == null ? '—' : `${value} ms`),
      },
      {
        key: 'request_id',
        title: copy.logs.requestId,
        search: { label: copy.logs.requestId },
        render: ({ row }) => (
          <span title={row.request_id ?? undefined}>
            {row.request_id ?? '—'}
          </span>
        ),
      },
    ],
    [copy]
  )

  return (
    <ManageDataPage
      key={tableKey}
      initialSearch={requestId ? { request_id: requestId } : undefined}
      selectable={false}
      title={copy.logs.title}
      description={copy.logs.description}
      columns={columns}
      rowKey={(row) => row.id}
      fetchPage={async ({ page, pageSize, search }, signal) => {
        // Reflect only submitted filters. Updating the URL keeps this table
        // mounted, so pagination and searching still issue one request each.
        const submitted = String(search.request_id ?? '').trim()
        if (submitted !== (params.get('request_id') ?? '')) {
          const next = new URLSearchParams(params)
          if (submitted) next.set('request_id', submitted)
          else next.delete('request_id')
          setParams(next, {
            replace: true,
            state: { ...location.state, auditTableKey: tableKey },
          })
        }
        const severity = String(search.severity ?? '').trim()
        const result = await fetchAdminLogs(
          {
            limit: 100,
            requestId: submitted || undefined,
            severity:
              severity && severity !== 'all'
                ? (severity as
                    | 'debug'
                    | 'info'
                    | 'warning'
                    | 'error'
                    | 'critical')
                : undefined,
            eventType: String(search.event_type ?? '').trim() || undefined,
          },
          signal
        )
        const rows = result.events ?? []
        const start = (page - 1) * pageSize
        return { rows: rows.slice(start, start + pageSize), total: rows.length }
      }}
      toolbar={{
        right: ({ refresh, isLoading }) => (
          <Button
            variant="outline"
            loading={isLoading}
            onClick={() => void refresh()}
          >
            <SunIcon name="refresh-cw" />
            {copy.logs.refresh}
          </Button>
        ),
      }}
    />
  )
}
