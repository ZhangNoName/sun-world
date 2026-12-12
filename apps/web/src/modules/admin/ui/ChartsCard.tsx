import { useEffect, useRef, useState } from 'react'
import type { EChartsOption } from 'echarts'
import type { EChartsType } from 'echarts/core'
import { SwButton } from '@sun-world/ui/sw-button'
import { useManageCopy } from '../manageCopy'

export function ChartsCard({
  options,
  label,
  dark = false,
}: {
  options: EChartsOption
  label: string
  dark?: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const copy = useManageCopy().overview
  const [failed, setFailed] = useState(false)
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  )
  useEffect(() => {
    if (visible || !host.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
      },
      { rootMargin: '80px 0px' }
    )
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [visible])
  const instance = useRef<EChartsType | undefined>(undefined)
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
    try {
      instance.current?.setOption(options, { notMerge: true })
    } catch {
      setFailed(true)
    }
  }, [options])

  useEffect(() => {
    if (!visible || failed) return
    let observer: ResizeObserver | undefined
    let disposed = false
    void import('./echarts')
      .then(({ init }) => {
        if (disposed || !host.current) return
        const chart = dark ? init(host.current, 'dark') : init(host.current)
        instance.current = chart
        chart.setOption(latest.current)
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => {
            if (!disposed) chart.resize()
          })
          observer.observe(host.current)
        }
      })
      .catch(() => {
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      observer?.disconnect()
      const chart = instance.current
      instance.current = undefined
      chart?.dispose()
    }
  }, [visible, failed, dark])
  if (failed)
    return (
      <div className="admin-error-state">
        <p role="alert" className="admin-error">
          {copy.chartUnavailable}
        </p>
        <SwButton size="sm" variant="outline" onClick={() => setFailed(false)}>
          {copy.retry}
        </SwButton>
      </div>
    )
  return <div className="chart-card" ref={host} role="img" aria-label={label} />
}
