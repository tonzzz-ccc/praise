import { createElement } from 'react'
import { Flex, Typography } from 'antd'
import { AppstoreOutlined } from '@ant-design/icons'
import { useLocation } from 'react-router-dom'
import { findActivePath, navigation } from '../config/navigation'

// Each page with its menu icon; sub-pages without one (System Settings) use their group's icon.
const navItems = navigation.flatMap((category) => category.items.map((item) => ({ ...item, icon: item.icon ?? category.icon })))

// One consistent header for every page, drawn as the title band of the page card (as in EMIS):
// the page's menu icon on a green tile, a title, an optional muted subtitle, and an optional
// right-aligned action (e.g. a primary button). Styling only.
export default function PageHeader({ title, subtitle, extra }) {
  const { pathname } = useLocation()
  const activePath = findActivePath(navItems, pathname)
  const icon = navItems.find((item) => item.path === activePath)?.icon ?? AppstoreOutlined

  return (
    <Flex className="page-header" justify="space-between" align="center" gap={16} wrap="wrap">
      <Flex align="center" gap={12} style={{ minWidth: 0 }}>
        <span className="page-header-icon" aria-hidden>
          {createElement(icon)}
        </span>
        <div style={{ minWidth: 0 }}>
          <Typography.Title level={3} className="page-header-title">
            {title}
          </Typography.Title>
          {subtitle && <span className="page-header-sub">{subtitle}</span>}
        </div>
      </Flex>
      {extra}
    </Flex>
  )
}
