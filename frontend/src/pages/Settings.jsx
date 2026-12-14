import PageHeader from '../components/PageHeader'
import SystemSettings from '../components/SystemSettings'

// System Settings > General: how the system looks for everyone. Award cycles have their own
// module (Award Cycles) since 2026-12-14.
export default function Settings() {
  return (
    <>
      <PageHeader title="Settings" subtitle="How the system looks for everyone, such as the sidebar logo." />
      <SystemSettings />
    </>
  )
}
