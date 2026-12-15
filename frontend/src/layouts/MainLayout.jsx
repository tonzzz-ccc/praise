import { createElement, useEffect, useState } from 'react'
import {
  Alert,
  Button,
  ConfigProvider,
  Drawer,
  Dropdown,
  Flex,
  Grid,
  Layout,
  Menu,
  Select,
} from 'antd'
import {
  DoubleLeftOutlined,
  DoubleRightOutlined,
  DownOutlined,
  EyeOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SunOutlined,
  TrophyOutlined,
} from '@ant-design/icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { findActivePath, navigation, visibleNavigation } from '../config/navigation'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { brandingLogo, useBranding } from '../hooks/useBranding'
import { useThemeMode } from '../hooks/useThemeMode'
import NotificationBell from '../components/NotificationBell'
import { listCycles, profilePhotoUrl } from '../services/api'
import { playFarewell } from '../utils/fireworks'

const { Header, Sider, Content } = Layout

// Sidebar menu look (same as EMIS): white text on the green gradient card, the current page on a
// lighter translucent background.
const siderMenuTheme = {
  components: {
    Menu: {
      itemBg: 'transparent',
      subMenuItemBg: 'transparent',
      popupBg: '#065f46',
      itemColor: 'rgba(255, 255, 255, 0.78)',
      itemHoverColor: '#fff',
      itemHoverBg: 'rgba(255, 255, 255, 0.10)',
      itemActiveBg: 'rgba(255, 255, 255, 0.14)',
      itemSelectedBg: 'rgba(255, 255, 255, 0.18)',
      itemSelectedColor: '#fff',
      // A group holding the current page (System Settings) would otherwise take the primary green,
      // which matches the sidebar and hides its label.
      subMenuItemSelectedColor: '#fff',
      groupTitleColor: 'rgba(255, 255, 255, 0.5)',
      activeBarBorderWidth: 0,
      itemHeight: 44,
      itemMarginInline: 0,
      itemMarginBlock: 2,
      itemBorderRadius: 12,
      subMenuItemBorderRadius: 10,
      iconMarginInlineEnd: 10,
    },
  },
}

// The header avatar: the employee's EMIS profile picture, or their initials when they have none
// (or it cannot be loaded).
function AccountAvatar({ me }) {
  const [failedVersion, setFailedVersion] = useState(null)
  const version = me.photo_version
  return (
    <span className="praise-header-avatar" aria-hidden>
      {version && failedVersion !== version ? (
        <img src={profilePhotoUrl(version)} alt="" onError={() => setFailedVersion(version)} />
      ) : (
        initials(me.name)
      )}
    </span>
  )
}

// Two letters for the avatar, e.g. "JUAN DELA CRUZ" -> "JC".
function initials(name = '') {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const last = words.length > 1 ? words[words.length - 1][0] : ''
  return `${words[0][0]}${last}`.toUpperCase()
}

function previewOptions(access) {
  if (!access) return []

  const roles = access.roles.filter((role) => !role.is_admin)
  const groups = [
    {
      label: 'Roles',
      options: [
        { value: '', label: 'Myself' },
        ...roles.map((role) => ({
          value: `role:${role.id}`,
          label: role.name,
        })),
      ],
    },
  ]
  if (access.users.length > 0) {
    groups.push({
      label: 'People with custom access',
      options: access.users.map((user) => ({
        value: `user:${user.employee_id}`,
        label: user.name,
      })),
    })
  }
  return groups
}

// The open cycle, shown as a status pill in the header. Hidden when none is open or the user
// cannot read cycles.
function CyclePill() {
  const { data: cycles, reload } = useApi(listCycles, { live: ['cycles'] })
  // Settings announces saved cycles, so the pill follows a newly opened cycle without a reload.
  useEffect(() => {
    window.addEventListener('praise:cycles-changed', reload)
    return () => window.removeEventListener('praise:cycles-changed', reload)
  }, [reload])
  const cycle = cycles?.find((item) => item.status === 'open')
  if (!cycle) return null
  return (
    <span className="praise-header-cycle">
      <span className="praise-header-cycle-dot" aria-hidden />
      {cycle.name} · Nominations open
    </span>
  )
}

export default function MainLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { access, can, canManageAccess, error, me, preview, setPreview, signOut } = useAccess()
  const screens = Grid.useBreakpoint()
  const branding = useBranding()
  const sidebarLogo = brandingLogo(branding, 'sidebar')
  const themeMode = useThemeMode()

  // Play the farewell from the account button, then sign out. playFarewell signs out immediately if
  // motion is reduced or the animation cannot run, so logout is never blocked.
  const handleSignOut = () =>
    playFarewell(signOut, { name: me?.name, origin: document.querySelector('.praise-header-account') })

  const categories = visibleNavigation(can)
  const activePath = findActivePath(
    categories.flatMap((category) => category.items),
    pathname,
  )
  const menuItems = categories.map((category) => ({
    type: category.collapsible ? undefined : 'group',
    key: category.key,
    label: category.label,
    icon: category.icon && createElement(category.icon),
    children: category.items.map((item) => ({
      key: item.path,
      icon: item.icon && createElement(item.icon),
      label: item.label,
    })),
  }))
  const activeCategory = categories.find((category) => category.items.some((item) => item.path === activePath))
  const activeItem = activeCategory?.items.find((item) => item.path === activePath)
  const [defaultOpenKeys] = useState(() =>
    navigation
      .filter((category) => category.collapsible && findActivePath(category.items, pathname))
      .map((category) => category.key),
  )

  // Phones (below md) get the sidebar as a slide-in drawer instead of a fixed column, so pages
  // use the full width. Before the first breakpoint reading, screens is empty: treat it as desktop.
  const isMobile = screens.md === false
  const isCollapsed = collapsed && !isMobile
  const toggleSidebar = () => (isMobile ? setMobileOpen(true) : setCollapsed(!collapsed))

  const sidebar = (
    <div className="praise-sider-inner">
      <div className="praise-sider-brand">
        <span className="praise-sider-brand-logo" aria-hidden>
          {sidebarLogo ? <img src={sidebarLogo} alt="" /> : <TrophyOutlined />}
        </span>
        {!isCollapsed && (
          <span className="praise-sider-brand-text">
            <span className="praise-sider-brand-name">PRAISE</span>
            <span className="praise-sider-brand-tagline">Program on Awards and Incentives for Service Excellence</span>
          </span>
        )}
      </div>
      {/* The menu scrolls on its own if it is taller than the sidebar; the sidebar never
            moves with the page. */}
      <div className="praise-sider-menu">
        <ConfigProvider theme={siderMenuTheme}>
          <Menu
            mode="inline"
            defaultOpenKeys={defaultOpenKeys}
            selectedKeys={activePath ? [activePath] : []}
            items={menuItems}
            onClick={({ key }) => {
              navigate(key)
              setMobileOpen(false)
            }}
          />
        </ConfigProvider>
      </div>

      {!isMobile && (
        <div className="praise-sider-footer">
          <button
            type="button"
            className="praise-sider-collapse"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <DoubleRightOutlined /> : <DoubleLeftOutlined />}
            {!collapsed && <span>Collapse sidebar</span>}
          </button>
        </div>
      )}
    </div>
  )

  return (
    // Full-viewport height: the sidebar and header stay put while only the content area scrolls.
    <Layout className="praise-shell" style={{ height: '100dvh', overflow: 'hidden' }}>
      {isMobile ? (
        <Drawer
          placement="left"
          size={260}
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          closable={false}
          rootClassName="praise-sider praise-sider-drawer"
          styles={{
            section: { background: 'transparent', boxShadow: 'none' },
            body: { padding: 12, display: 'flex', flexDirection: 'column' },
          }}
        >
          {sidebar}
        </Drawer>
      ) : (
        <Sider
          trigger={null}
          collapsible
          collapsed={collapsed}
          breakpoint="lg"
          onBreakpoint={setCollapsed}
          theme="light"
          width={268}
          collapsedWidth={92}
          className="praise-sider"
        >
          {sidebar}
        </Sider>
      )}

      <Layout className="praise-main">
        <Header className="praise-header">
          <Flex align="center" gap={12} className="praise-header-left">
            <Button
              className="praise-header-icon-button"
              aria-label={isMobile ? 'Open menu' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              icon={isMobile ? <MenuOutlined /> : collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={toggleSidebar}
            />
            {activeItem && (
              <div className="praise-header-title-wrap">
                <h1 className="praise-header-title">{activeItem.label}</h1>
                {screens.md && activeItem.description && <p className="praise-header-sub">{activeItem.description}</p>}
              </div>
            )}
          </Flex>

          <Flex align="center" gap={screens.md ? 10 : 6} className="praise-header-right">
            {screens.xl && <CyclePill />}
            {canManageAccess && (
              <Select
                aria-label="Preview as"
                className="praise-header-preview"
                style={{ width: screens.xl ? 210 : screens.sm ? 160 : 130 }}
                value={preview}
                onChange={setPreview}
                options={previewOptions(access)}
                prefix={<EyeOutlined />}
                labelRender={({ label }) => (screens.xl ? <>Viewing as: {label}</> : label)}
              />
            )}
            <Button
              className="praise-header-icon-button"
              aria-label={themeMode.isDark ? 'Switch to day mode' : 'Switch to night mode'}
              title={themeMode.isDark ? 'Day mode' : 'Night mode'}
              icon={themeMode.isDark ? <SunOutlined /> : <MoonOutlined />}
              onClick={themeMode.toggle}
            />
            <NotificationBell />
            <Dropdown
              trigger={['click']}
              placement="bottomRight"
              menu={{
                items: [
                  // The name and role are hidden in the header on phones, so show them here.
                  ...(screens.lg
                    ? []
                    : [{ key: 'name', disabled: true, label: `${me.name} (${me.role_name})` }, { type: 'divider' }]),
                  {
                    key: 'sign-out',
                    icon: <LogoutOutlined />,
                    label: 'Sign out',
                    onClick: handleSignOut,
                  },
                ],
              }}
            >
              <button type="button" className="praise-header-account" aria-label="Account menu">
                <AccountAvatar me={me} />
                {screens.lg && (
                  <span className="praise-header-account-text">
                    <span className="praise-header-account-name">{me.name}</span>
                    <span className="praise-header-account-role">{me.role_name}</span>
                  </span>
                )}
                <DownOutlined className="praise-header-account-caret" />
              </button>
            </Dropdown>
          </Flex>
        </Header>

        {/* Each page sits on one white card, as in EMIS. The card always ends where the sidebar
            ends, and only the inside of the card scrolls. */}
        <Content className="praise-content">
          <div className="praise-page">
            <div className="praise-page-body">
              {error && <Alert type="error" title={error.message} style={{ marginBottom: 16 }} />}
              <Outlet />
            </div>
          </div>
        </Content>
      </Layout>
    </Layout>
  )
}
