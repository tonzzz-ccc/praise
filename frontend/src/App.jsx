import { ConfigProvider, Result, Spin, theme as antdTheme } from 'antd'
import { Routes, Route, Navigate } from 'react-router-dom'
import AccessProvider from './components/AccessProvider'
import RequireAccess from './components/RequireAccess'
import RequireLogin from './components/RequireLogin'
import { visibleNavigation } from './config/navigation'
import { useAccess } from './hooks/useAccess'
import { useThemeMode } from './hooks/useThemeMode'
import MainLayout from './layouts/MainLayout'
import AccessManagement from './pages/AccessManagement'
import AwardCategories from './pages/AwardCategories'
import CohApproval from './pages/CohApproval'
import CohChoice from './pages/CohChoice'
import Committee from './pages/Committee'
import Dashboard from './pages/Dashboard'
import Endorsement from './pages/Endorsement'
import ForgotPassword from './pages/ForgotPassword'
import Login from './pages/Login'
import NominationForm from './pages/NominationForm'
import Nominations from './pages/Nominations'
import Placeholder from './pages/Placeholder'
import Records from './pages/Records'
import Reports from './pages/Reports'
import Screening from './pages/Screening'
import AwardCycles from './pages/AwardCycles'
import Settings from './pages/Settings'
import SignatureAudit from './pages/SignatureAudit'
import Validation from './pages/Validation'

function FirstAllowedPage() {
  const { can, isReady } = useAccess()
  if (!isReady) return <Spin />

  const [category] = visibleNavigation(can)
  if (!category) {
    return <Result status="403" title="No access" subTitle="No pages have been enabled for this account." />
  }
  return <Navigate to={category.items[0].path} replace />
}

function protectedPage(permission, page) {
  return <RequireAccess permission={permission}>{page}</RequireAccess>
}

// Light theme: the EMIS look. Night mode starts from Ant Design's dark algorithm with the same
// green, lighter text tokens, and surfaces matching theme.css.
const baseToken = {
  // EMIS green (emerald). Links follow it too (antd otherwise takes them from the blue info color).
  colorPrimary: '#065f46',
  colorLink: '#047857',
  colorBgLayout: '#f5f5f7',
  borderRadius: 8,
  borderRadiusLG: 16,
  // Same typeface and sizes as EMIS: DM Sans (bundled locally, see main.jsx) at 14px, with
  // semibold rather than bold headings. Hint text stays darker than antd's default (its
  // 0.45 grey is below the 4.5:1 contrast minimum), and small buttons a bit taller.
  fontFamily: "'DM Sans Variable', 'DM Sans', 'Segoe UI', sans-serif",
  fontSize: 14,
  fontWeightStrong: 600,
  fontSizeHeading1: 30,
  fontSizeHeading2: 24,
  fontSizeHeading3: 20,
  fontSizeHeading4: 17,
  fontSizeHeading5: 15,
  colorTextHeading: '#111827',
  colorTextTertiary: 'rgba(0, 0, 0, 0.6)',
  colorTextDescription: 'rgba(0, 0, 0, 0.6)',
  colorTextPlaceholder: 'rgba(0, 0, 0, 0.45)',
  controlHeightSM: 28,
}

const darkToken = {
  colorPrimary: '#059669',
  colorLink: '#34d399',
  colorBgLayout: '#0b100f',
  colorBgContainer: '#141b19',
  colorBgElevated: '#1a2321',
  colorBorder: '#2f3a37',
  colorBorderSecondary: '#232c2a',
  colorTextHeading: '#e8ecea',
  colorTextTertiary: 'rgba(255, 255, 255, 0.6)',
  colorTextDescription: 'rgba(255, 255, 255, 0.6)',
  colorTextPlaceholder: 'rgba(255, 255, 255, 0.4)',
}

function themeFor(isDark) {
  return {
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: isDark ? { ...baseToken, ...darkToken } : baseToken,
    components: {
      Button: { borderRadius: 10, fontWeight: 600, primaryShadow: isDark ? 'none' : '0 3px 10px rgba(6, 95, 70, 0.25)' },
      Table: isDark
        ? { headerBg: '#18201e', headerSplitColor: 'transparent', borderColor: '#222b28', rowHoverBg: '#1a2421' }
        : { headerBg: '#fafafa', headerSplitColor: 'transparent', borderColor: '#f0f0f0' },
      Card: { headerFontSize: 16 },
      Progress: { defaultColor: '#059669', colorSuccess: isDark ? '#10b981' : '#047857', remainingColor: isDark ? '#29332f' : '#f3f4f6' },
    },
  }
}

export default function App() {
  const { isDark } = useThemeMode()
  return (
    <ConfigProvider theme={themeFor(isDark)}>
      <AccessProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route element={<RequireLogin><MainLayout /></RequireLogin>}>
            <Route index element={<FirstAllowedPage />} />
            <Route path="/dashboard" element={protectedPage('dashboard', <Dashboard />)} />
            <Route path="/award-categories" element={protectedPage('award_categories', <AwardCategories />)} />
            <Route path="/nominations" element={protectedPage('nominations', <Nominations />)} />
            <Route path="/nominations/new" element={protectedPage('nominations.create', <NominationForm key="new" />)} />
            <Route path="/nominations/:id/edit" element={protectedPage('nominations.create', <NominationForm key="edit" />)} />
            <Route path="/validation" element={protectedPage('validation', <Validation />)} />
            <Route path="/screening" element={protectedPage('screening', <Screening />)} />
            <Route path="/endorsement" element={protectedPage('endorsement', <Endorsement />)} />
            <Route path="/coh-approval" element={protectedPage('coh_approval', <CohApproval />)} />
            <Route path="/coh-choice" element={protectedPage('coh_choice', <CohChoice />)} />
            <Route path="/committee" element={protectedPage('committee', <Committee />)} />
            <Route path="/records" element={protectedPage('records', <Records />)} />
            <Route path="/reports" element={protectedPage('reports', <Reports />)} />
            <Route path="/award-cycles" element={protectedPage('award_cycles', <AwardCycles />)} />
            <Route path="/settings" element={protectedPage('settings', <Settings />)} />
            <Route path="/settings/access-management" element={protectedPage('access_management', <AccessManagement />)} />
            <Route path="/settings/signature-audit" element={protectedPage('signature_audit', <SignatureAudit />)} />
            <Route path="*" element={<Placeholder title="Page not found" />} />
          </Route>
        </Routes>
      </AccessProvider>
    </ConfigProvider>
  )
}
