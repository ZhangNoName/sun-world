import { Link } from 'react-router'
import { SunIcon } from '@sun-world/icons/react'

import './toolbox.css'

const tools = [
  ['/canvas', 'canvas', '画布编辑器', '绘制图形，保存画布项目。'],
  ['/video', 'file-video', 'HLS 播放器', '输入地址，播放 HLS 视频流。'],
  ['/keep', 'map-pin', 'TCX 生成器', '将跑步记录保存为 TCX 文件。'],
  [
    '/tools/metaphysics',
    'calendar',
    '命运 · 观象',
    '了解八字、六爻与黄历的用法。',
  ],
] as const

export default function ToolsPage() {
  return (
    <main className="toolbox">
      <h1>工具箱</h1>
      <Link className="tool-feature" to="/tools/map-tiles">
        <div>
          <small>游戏素材</small>
          <h2>地图切图</h2>
          <p>将地图按网格切成 PNG，导出 JSON 坐标。</p>
          <strong>
            打开工具 <SunIcon name="chevron-right" size={16} />
          </strong>
        </div>
        <div className="tool-sample" aria-hidden="true" />
      </Link>
      {tools.map(([path, icon, title, description]) => (
        <Link className="tool-entry" to={path} key={path}>
          <span>
            <SunIcon name={icon} size={23} />
          </span>
          <div>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          <SunIcon name="chevron-right" size={18} />
        </Link>
      ))}
    </main>
  )
}
