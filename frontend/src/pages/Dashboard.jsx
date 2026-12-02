import { Alert, Button, Card, Col, Empty, Row, Skeleton } from 'antd'
import { ArrowRightOutlined, CalendarOutlined, FormOutlined, PlusOutlined, TeamOutlined, TrophyOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { getNomineesPerCategory, listCycles, listMyNominations } from '../services/api'
import { formatDate } from '../utils/format'
import './Dashboard.css'

const DAY = 24 * 60 * 60 * 1000

const toDate = (value) => new Date(`${value.slice(0, 10)}T00:00:00`)
const todayString = () => new Date().toLocaleDateString('en-CA')
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

// Where today falls in the nomination window, counted in whole days and including both end dates.
function windowState(cycle) {
  const today = toDate(todayString())
  const start = toDate(cycle.nomination_start)
  const end = toDate(cycle.nomination_end)
  const totalDays = Math.round((end - start) / DAY) + 1

  if (today < start) {
    const days = Math.round((start - today) / DAY)
    return { isOpen: false, label: 'Not yet open', count: days, unit: days === 1 ? 'day until it opens' : 'days until it opens', percent: 0 }
  }
  if (today > end) return { isOpen: false, label: 'Closed', count: 0, unit: 'days left', percent: 100 }

  const daysLeft = Math.round((end - today) / DAY) + 1
  return {
    isOpen: true,
    label: 'Nominations open',
    count: daysLeft,
    unit: daysLeft === 1 ? 'day left' : 'days left',
    percent: Math.round(((totalDays - daysLeft) / totalDays) * 100),
  }
}

// The open cycle's nomination window (set in Settings > General), as a green banner.
function NominationPeriod({ cycles, error }) {
  const { can } = useAccess()
  const cycle = cycles?.find((item) => item.status === 'open')

  if (error) return <Alert type="error" title={error.message} />
  if (!cycles) return <Card><Skeleton active /></Card>
  if (!cycle) {
    return (
      <Card>
        <Empty
          description={
            can('settings')
              ? 'No award cycle is open. Set one up in System Settings > General.'
              : 'Nominations are not open yet. You will be able to nominate once the Secretariat opens the next cycle.'
          }
        >
          {can('settings') && (
            <Link to="/settings">
              <Button type="primary">Go to Settings</Button>
            </Link>
          )}
        </Empty>
      </Card>
    )
  }

  const state = windowState(cycle)
  return (
    <section className="dash-hero" aria-label="Nomination period">
      <div className="dash-hero-main">
        <span className={`dash-hero-pill${state.isOpen ? ' is-open' : ''}`}>
          <span className="dash-hero-pill-dot" aria-hidden />
          {state.label}
        </span>
        <h2 className="dash-hero-title">{cycle.name} nominations</h2>
        <p className="dash-hero-dates">
          <CalendarOutlined /> {formatDate(cycle.nomination_start)} to {formatDate(cycle.nomination_end)}
        </p>
        {state.isOpen && can('nominations.create') && (
          <Link to="/nominations/new">
            <Button size="large" icon={<PlusOutlined />} className="dash-hero-cta">
              Submit a Nomination
            </Button>
          </Link>
        )}
      </div>

      <div className="dash-hero-side">
        <div className="dash-hero-count">
          <span className="dash-hero-count-value">{state.count}</span>
          <span className="dash-hero-count-unit">{state.unit}</span>
        </div>
        <div className="dash-hero-progress">
          <div
            className="dash-hero-track"
            role="progressbar"
            aria-label="Nomination period elapsed"
            aria-valuenow={state.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div style={{ width: `${state.percent}%` }} />
          </div>
          <span>{state.percent}% of the period has passed</span>
        </div>
      </div>
    </section>
  )
}

// One summary tile, as in EMIS: small label, big value, a note, and a tinted icon on the right.
function StatTile({ label, value, note, icon, tone, loading }) {
  return (
    <div className={`dash-stat tone-${tone}`}>
      {loading ? (
        <Skeleton active paragraph={{ rows: 1 }} title={{ width: '50%' }} />
      ) : (
        <>
          <div className="dash-stat-text">
            <div className="dash-stat-label">{label}</div>
            <div className="dash-stat-value">{value}</div>
            <div className="dash-stat-note">{note}</div>
          </div>
          <span className="dash-stat-icon" aria-hidden>
            {icon}
          </span>
        </>
      )}
    </div>
  )
}

// The next scheduled awarding ceremony (set per cycle in Settings > General). Falls back to the
// most recent past ceremony so the date stays visible right after the event.
function CeremonyTile({ cycles }) {
  if (!cycles) return <StatTile loading tone="green" />
  const today = todayString()
  const scheduled = cycles.filter((cycle) => cycle.ceremony_date).sort((a, b) => a.ceremony_date.localeCompare(b.ceremony_date))
  const cycle = scheduled.find((item) => item.ceremony_date.slice(0, 10) >= today) ?? scheduled.at(-1)

  if (!cycle) {
    return <StatTile label="Awarding ceremony" value="Not scheduled" note="Set per award cycle in Settings." icon={<CalendarOutlined />} tone="green" />
  }

  const days = Math.round((toDate(cycle.ceremony_date) - toDate(today)) / DAY)
  const when = days > 1 ? `In ${days} days` : days === 1 ? 'Tomorrow' : days === 0 ? 'Today' : 'Held'
  return (
    <StatTile
      label="Awarding ceremony"
      value={formatDate(cycle.ceremony_date)}
      note={`${when} · ${cycle.name}`}
      icon={<CalendarOutlined />}
      tone="green"
    />
  )
}

// The signed-in user's own nominations in the open cycle.
function MyNominationsTile({ cycleId }) {
  const { data, error } = useApi(listMyNominations)
  if (error) return <Alert type="error" title={error.message} />
  if (!data) return <StatTile loading tone="amber" />

  const mine = cycleId ? data.filter((nomination) => nomination.cycle_id === cycleId) : data
  const drafts = mine.filter((nomination) => nomination.status === 'draft').length

  return (
    <StatTile
      label={cycleId ? 'My nominations this cycle' : 'My nominations'}
      value={mine.length}
      note={
        mine.length > 0 ? (
          `${plural(drafts, 'draft')}, ${mine.length - drafts} submitted`
        ) : (
          <Link to="/nominations">
            Go to Nominations <ArrowRightOutlined />
          </Link>
        )
      }
      icon={<FormOutlined />}
      tone="amber"
    />
  )
}

function TotalNomineesTile({ data }) {
  if (!data) return <StatTile loading tone="blue" />
  const total = data.categories.reduce((sum, category) => sum + category.total, 0)
  return (
    <StatTile
      label="Total nominees"
      value={total}
      note={`Across ${plural(data.categories.length, 'active award')}${data.cycle ? ` in ${data.cycle.name}` : ''}`}
      icon={<TeamOutlined />}
      tone="blue"
    />
  )
}

// Submitted nominations per award in the open cycle, largest first. Drafts and disqualified ones
// are left out.
function NomineesPerAward({ data, error }) {
  if (error) return <Alert type="error" title={error.message} />
  if (!data) return <Card><Skeleton active /></Card>
  if (!data.cycle) return null

  const total = data.categories.reduce((sum, category) => sum + category.total, 0)
  const ranked = [...data.categories].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  const max = Math.max(1, ...ranked.map((category) => category.total))

  return (
    <section className="dash-panel">
      <header className="dash-panel-head">
        <span className="dash-panel-icon" aria-hidden>
          <TrophyOutlined />
        </span>
        <div>
          <h3 className="dash-panel-title">Nominees per award</h3>
          <p className="dash-panel-sub">
            {data.cycle.name} · {plural(total, 'submitted nomination')}
          </p>
        </div>
      </header>

      {ranked.length === 0 ? (
        <Empty description="No active awards." style={{ padding: '24px 0' }} />
      ) : total === 0 ? (
        <p className="dash-panel-empty">No nominations have been submitted yet this cycle.</p>
      ) : (
        <ol className="dash-awards">
          {ranked.map((category, index) => (
            <li key={category.id} className={`dash-award${category.total === 0 ? ' is-empty' : ''}`}>
              <span className="dash-award-rank">{index + 1}</span>
              <div className="dash-award-body">
                <div className="dash-award-row">
                  <span className="dash-award-name">{category.name}</span>
                  <span className="dash-award-count">{plural(category.total, 'nominee')}</span>
                </div>
                <div
                  className="dash-award-track"
                  role="img"
                  aria-label={`${category.name}: ${plural(category.total, 'nominee')}`}
                >
                  <div style={{ width: `${(category.total / max) * 100}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export default function Dashboard() {
  const { can } = useAccess()
  const { data: cycles, error: cyclesError } = useApi(listCycles)
  const { data: nominees, error: nomineesError } = useApi(getNomineesPerCategory)
  const openCycle = cycles?.find((cycle) => cycle.status === 'open')
  const showMine = can('nominations')
  const span = showMine ? 8 : 12

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of awards and nomination activity." />
      <div className="dash">
        <NominationPeriod cycles={cycles} error={cyclesError} />
        <Row gutter={[16, 16]}>
          <Col xs={24} md={span}>
            <CeremonyTile cycles={cycles} />
          </Col>
          {showMine && (
            <Col xs={24} md={span}>
              <MyNominationsTile cycleId={openCycle?.id} />
            </Col>
          )}
          <Col xs={24} md={span}>
            <TotalNomineesTile data={nominees} />
          </Col>
        </Row>
        <NomineesPerAward data={nominees} error={nomineesError} />
      </div>
    </>
  )
}
