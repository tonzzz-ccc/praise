import { Alert, Button, Card, Col, Empty, Row, Skeleton } from 'antd'
import {
  ArrowRightOutlined,
  AuditOutlined,
  CalendarOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CrownOutlined,
  FormOutlined,
  PieChartOutlined,
  PlusOutlined,
  SendOutlined,
  StarOutlined,
  StopOutlined,
  TeamOutlined,
  TrophyFilled,
  TrophyOutlined,
  ApartmentOutlined,
  WarningOutlined,
  FallOutlined,
  RiseOutlined,
} from '@ant-design/icons'
import { Link } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { getDashboard, listMyNominations } from '../services/api'
import { formatDate, formatRelativeTime, todayString } from '../utils/format'
import './Dashboard.css'

const DAY = 24 * 60 * 60 * 1000

const toDate = (value) => new Date(`${value.slice(0, 10)}T00:00:00`)
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const daysFromToday = (value) => Math.round((toDate(value) - toDate(todayString())) / DAY)

// EMIS stores many names in capitals; show them as "Juan Dela Cruz".
// Roman numerals ("Chief of Hospital III") stay in capitals.
const titleCase = (text) =>
  (text ?? '')
    .toLowerCase()
    .replace(/(^|[\s(-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase())
    .replace(/\b[IVX]+\b/gi, (word) => (/^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/i.test(word) ? word.toUpperCase() : word))
const initials = (name) =>
  (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .filter((_, index, all) => index === 0 || index === all.length - 1)
    .join('')
    .toUpperCase()

const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const shortRange = (start, end) => {
  const from = toDate(start)
  const to = toDate(end)
  if (start === end) return shortDay.format(from)
  if (from.getMonth() === to.getMonth()) return `${shortDay.format(from)}–${to.getDate()}`
  return `${shortDay.format(from)} – ${shortDay.format(to)}`
}

// The Dashboard sums up the whole process, so any change there reloads it.
const DASHBOARD_TOPICS = ['nominations', 'cycles', 'categories', 'committee', 'screening', 'awarding']

// Index of 'Awarding ceremony' in stagesOf (the stage the server reports in data.stage).
const AWARDING_STAGE = 3

const CYCLE_STATUS = { open: 'Open', screening: 'Under evaluation', closed: 'Closed', draft: 'Not yet open' }

// The four stages of a cycle, in the order the process runs. Only nominations and the ceremony
// have dates in the cycle settings; the middle stages follow the work itself.
function stagesOf(cycle) {
  const dayAfterClose = new Date(toDate(cycle.nomination_end).getTime() + DAY)
  return [
    { label: 'Nominations', when: shortRange(cycle.nomination_start, cycle.nomination_end) },
    { label: 'Validation and screening', when: `From ${shortDay.format(dayAfterClose)}` },
    { label: 'COH approval', when: 'After endorsement' },
    { label: 'Awarding ceremony', when: cycle.ceremony_date ? shortDay.format(toDate(cycle.ceremony_date)) : 'Date not set' },
  ]
}

function heroCount(cycle, stage) {
  if (stage === 0) {
    const days = daysFromToday(cycle.nomination_start)
    if (days > 0) return { count: days, unit: days === 1 ? 'day until nominations open' : 'days until nominations open' }
    const left = daysFromToday(cycle.nomination_end) + 1
    return { count: left, unit: left === 1 ? 'day left to nominate' : 'days left to nominate' }
  }
  if (cycle.ceremony_date) {
    const days = daysFromToday(cycle.ceremony_date)
    if (days > 0) return { count: days, unit: days === 1 ? 'day to ceremony' : 'days to ceremony' }
    if (days === 0) return { count: null, unit: 'Ceremony today' }
  }
  return null
}

// The current cycle as a green banner with its stage stepper.
function CycleBanner({ data }) {
  const { can } = useAccess()
  const { cycle, stage } = data

  if (!cycle) {
    return (
      <Card>
        <Empty
          description={
            can('award_cycles')
              ? 'No award cycle is set up yet. Add one in Award Cycles.'
              : 'Nominations are not open yet. You will be able to nominate once the Secretariat opens the next cycle.'
          }
        >
          {can('award_cycles') && (
            <Link to="/award-cycles">
              <Button type="primary">Go to Award Cycles</Button>
            </Link>
          )}
        </Empty>
      </Card>
    )
  }

  const nominationsOpen = stage === 0 && cycle.status === 'open' && daysFromToday(cycle.nomination_start) <= 0
  const count = heroCount(cycle, stage)
  const stages = stagesOf(cycle)

  return (
    <section className="dash-hero" aria-label="Award cycle">
      <div className="dash-hero-top">
        <div className="dash-hero-text">
          <h2 className="dash-hero-title">
            {cycle.name} nominations
            <span className={`dash-hero-status${nominationsOpen ? ' is-open' : ''}`}>
              {cycle.status === 'open' && !nominationsOpen && stage > 0 ? 'Under evaluation' : CYCLE_STATUS[cycle.status]}
            </span>
          </h2>
          <p className="dash-hero-dates">
            Nominations {daysFromToday(cycle.nomination_end) < 0 ? 'ran' : 'run'} {formatDate(cycle.nomination_start)} to{' '}
            {formatDate(cycle.nomination_end)}
          </p>
        </div>

        <div className="dash-hero-actions">
          {count && (
            <div className="dash-hero-count">
              {count.count !== null && <strong>{count.count}</strong>} {count.unit}
            </div>
          )}
          {nominationsOpen && can('nominations.create') && (
            <Link to="/nominations/new">
              <Button size="large" icon={<PlusOutlined />} className="dash-hero-cta">
                Submit a Nomination
              </Button>
            </Link>
          )}
        </div>
      </div>

      <ol className="dash-steps" aria-label="Cycle stages">
        {stages.map((item, index) => {
          const state = index < stage ? 'done' : index === stage ? 'current' : 'next'
          return (
            <li key={item.label} className={`dash-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <div className="dash-step-marker">
                <span className="dash-step-dot">{state === 'done' ? <CheckOutlined /> : index + 1}</span>
                {index < stages.length - 1 && <span className="dash-step-line" />}
              </div>
              <div className="dash-step-label">{item.label}</div>
              <div className="dash-step-when">{item.when}</div>
            </li>
          )
        })}
      </ol>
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

function CeremonyTile({ cycle }) {
  if (!cycle?.ceremony_date) {
    return <StatTile label="Awarding ceremony" value="Not scheduled" note="Set per award cycle in Settings." icon={<CalendarOutlined />} tone="green" />
  }
  const days = daysFromToday(cycle.ceremony_date)
  const when = days > 1 ? `In ${days} days` : days === 1 ? 'Tomorrow' : days === 0 ? 'Today' : 'Held'
  return (
    <StatTile label="Awarding ceremony" value={formatDate(cycle.ceremony_date)} note={`${when} · ${cycle.name}`} icon={<CalendarOutlined />} tone="green" />
  )
}

function TotalNomineesTile({ data }) {
  const total = data.categories.reduce((sum, category) => sum + category.total, 0)
  const diff = data.previous ? total - data.previous.total : null
  return (
    <StatTile
      label="Total nominees"
      value={total}
      note={
        <>
          <div>Across {plural(data.categories.length, 'active award')}</div>
          {diff !== null && (
            <div className={`dash-trend ${diff > 0 ? 'is-up' : diff < 0 ? 'is-down' : ''}`}>
              {diff > 0 ? <RiseOutlined /> : diff < 0 ? <FallOutlined /> : null} {diff > 0 ? '+' : ''}
              {diff} vs last cycle ({data.previous.total})
            </div>
          )}
        </>
      }
      icon={<TeamOutlined />}
      tone="blue"
    />
  )
}

// The signed-in user's own nominations in the current cycle.
function MyNominationsTile({ cycleId }) {
  const { data, error } = useApi(listMyNominations, { live: ['nominations', 'awarding'] })
  if (error) return <Alert type="error" title={error.message} />
  if (!data) return <StatTile loading tone="amber" />

  const mine = data.filter((nomination) => nomination.cycle_id === cycleId)
  const drafts = mine.filter((nomination) => nomination.status === 'draft').length

  return (
    <StatTile
      label="My nominations this cycle"
      value={mine.length}
      note={
        <>
          {mine.length > 0 && <div>{`${plural(drafts, 'draft')}, ${mine.length - drafts} submitted`}</div>}
          <Link to="/nominations" className="dash-stat-link">
            View my nominations <ArrowRightOutlined />
          </Link>
        </>
      }
      icon={<FormOutlined />}
      tone="amber"
    />
  )
}

function EmptyAwardsTile({ categories }) {
  const empty = categories.filter((category) => category.total === 0).length
  return (
    <StatTile
      label="Awards without nominees"
      value={`${empty} of ${categories.length}`}
      note={empty > 0 ? 'Consider extending or re-opening' : 'Every award has a nominee'}
      icon={<WarningOutlined />}
      tone={empty > 0 ? 'orange' : 'green'}
    />
  )
}

function Panel({ icon, title, subtitle, tone = 'green', className = '', children }) {
  return (
    <section className={`dash-panel ${className}`}>
      <header className="dash-panel-head">
        <span className={`dash-panel-icon tone-${tone}`} aria-hidden>
          {icon}
        </span>
        <div>
          <h3 className="dash-panel-title">{title}</h3>
          {subtitle && <p className="dash-panel-sub">{subtitle}</p>}
        </div>
      </header>
      {children}
    </section>
  )
}

// Submitted nominations per award in the cycle, largest first. Drafts and disqualified ones are
// left out.
function NomineesPerAward({ data }) {
  const total = data.categories.reduce((sum, category) => sum + category.total, 0)
  const ranked = [...data.categories].sort((a, b) => b.total - a.total)
  const max = Math.max(1, ...ranked.map((category) => category.total))

  return (
    <Panel icon={<TrophyOutlined />} title="Nominees per award" subtitle={`${data.cycle.name} · ${plural(total, 'submitted nomination')}`}>
      {ranked.length === 0 ? (
        <Empty description="No active awards." style={{ padding: '24px 0' }} />
      ) : (
        <ol className="dash-awards">
          {ranked.map((category, index) => (
            <li key={category.id} className={`dash-award${category.total === 0 ? ' is-empty' : ''}`}>
              <span className="dash-award-rank">{index + 1}</span>
              <div className="dash-award-body">
                <div className="dash-award-row">
                  <span className="dash-award-name">{category.name}</span>
                  <span className="dash-award-count">{category.total === 0 ? 'No nominees' : plural(category.total, 'nominee')}</span>
                </div>
                <div className="dash-award-track" role="img" aria-label={`${category.name}: ${plural(category.total, 'nominee')}`}>
                  <div style={{ width: `${(category.total / max) * 100}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}

// Every submitted nomination of the cycle by where it stands. Closed duplicates count with
// disqualified ones.
const STATUS_GROUPS = [
  { key: 'submitted', label: 'Submitted', statuses: ['submitted'], color: '#94a3b8' },
  { key: 'review', label: 'Under review', statuses: ['validated'], color: '#2563eb' },
  { key: 'shortlisted', label: 'Shortlisted', statuses: ['shortlisted', 'endorsed'], color: '#10b981' },
  { key: 'awarded', label: 'Awarded', statuses: ['awarded'], color: '#065f46' },
  { key: 'not_selected', label: 'Not selected', statuses: ['not_selected'], color: '#a78bfa' },
  { key: 'disqualified', label: 'Disqualified', statuses: ['disqualified', 'closed'], color: '#d97706' },
]

function StatusDonut({ statuses }) {
  const groups = STATUS_GROUPS.map((group) => ({ ...group, total: group.statuses.reduce((sum, status) => sum + (statuses[status] ?? 0), 0) }))
  const total = groups.reduce((sum, group) => sum + group.total, 0)
  const radius = 42
  const circumference = 2 * Math.PI * radius
  // Each segment starts where the ones before it end.
  const segments = groups
    .filter((group) => group.total > 0)
    .map((group, index, shown) => ({
      ...group,
      length: (group.total / total) * circumference,
      offset: shown.slice(0, index).reduce((sum, item) => sum + (item.total / total) * circumference, 0),
    }))

  return (
    <Panel icon={<PieChartOutlined />} title="Nomination status" subtitle="Where every nomination stands" tone="blue">
      <div className="dash-status">
        <svg className="dash-donut" viewBox="0 0 100 100" role="img" aria-label={`${plural(total, 'nomination')} by status`}>
          <circle cx="50" cy="50" r={radius} className="dash-donut-bg" />
          {segments.map((segment) => (
            <circle
              key={segment.key}
              cx="50"
              cy="50"
              r={radius}
              stroke={segment.color}
              strokeDasharray={`${segment.length} ${circumference - segment.length}`}
              strokeDashoffset={-segment.offset}
              transform="rotate(-90 50 50)"
            />
          ))}
          <text x="50" y="49" className="dash-donut-total">
            {total}
          </text>
          <text x="50" y="62" className="dash-donut-caption">
            total
          </text>
        </svg>
        <ul className="dash-legend">
          {groups.map((group) => (
            <li key={group.key} className={group.total === 0 ? 'is-empty' : ''}>
              <span className="dash-legend-dot" style={{ background: group.color }} />
              <span className="dash-legend-label">{group.label}</span>
              <span className="dash-legend-count">{group.total}</span>
              <span className="dash-legend-pct">{total ? Math.round((group.total / total) * 100) : 0}%</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  )
}

function NomineesByDivision({ divisions }) {
  const represented = divisions.filter((division) => division.total > 0).length
  const max = Math.max(1, ...divisions.map((division) => division.total))
  return (
    <Panel icon={<ApartmentOutlined />} title="Nominees by division" subtitle={`${represented} of ${plural(divisions.length, 'division')} represented`} tone="blue">
      {divisions.length === 0 ? (
        <p className="dash-panel-empty">No divisions on record in EMIS.</p>
      ) : (
        <ul className="dash-divisions">
          {divisions.map((division) => (
            <li key={division.name} className={division.total === 0 ? 'is-empty' : ''}>
              <span className="dash-division-name" title={titleCase(division.name)}>
                {titleCase(division.name)}
              </span>
              <span className="dash-division-track">
                <span style={{ width: `${(division.total / max) * 100}%` }} />
              </span>
              <span className="dash-division-count">{division.total}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

const ACTIVITY_ICONS = {
  submitted: { icon: <TrophyOutlined />, tone: 'green' },
  validated: { icon: <AuditOutlined />, tone: 'blue' },
  screened: { icon: <CheckOutlined />, tone: 'purple' },
  endorsed: { icon: <SendOutlined />, tone: 'blue' },
  awarded: { icon: <StarOutlined />, tone: 'amber' },
  disqualified: { icon: <StopOutlined />, tone: 'orange' },
}

function RecentActivity({ activity }) {
  return (
    <Panel icon={<ClockCircleOutlined />} title="Recent activity" subtitle="Latest updates this cycle">
      {activity.length === 0 ? (
        <p className="dash-panel-empty">Nothing has happened in this cycle yet.</p>
      ) : (
        <ul className="dash-activity">
          {activity.map((event, index) => {
            const look = ACTIVITY_ICONS[event.type] ?? ACTIVITY_ICONS.submitted
            return (
              <li key={`${event.type}-${event.at}-${index}`}>
                <span className={`dash-activity-icon tone-${look.tone}`} aria-hidden>
                  {look.icon}
                </span>
                <div>
                  <div className="dash-activity-text">{titleCaseNames(event)}</div>
                  <div className="dash-activity-time">{formatRelativeTime(event.at)}</div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

// Committee members' names come from EMIS in capitals.
const titleCaseNames = (event) => (event.type === 'screened' ? event.text.replace(/^(.*?) rated/, (_, name) => `${titleCase(name)} rated`) : event.text)

function HallOfFame({ hall }) {
  return (
    <Panel icon={<CrownOutlined />} title="Hall of Fame" subtitle={`${hall.cycle.name} awardees`} tone="amber">
      <div className="dash-fame">
        {hall.awardees.map((awardee) => (
          <article key={awardee.key} className="dash-fame-card">
            <TrophyFilled className="dash-fame-trophy" aria-hidden />
            <span className="dash-fame-avatar" aria-hidden>
              {awardee.nominee_type === 'section' ? <TeamOutlined /> : initials(awardee.name)}
            </span>
            <div className="dash-fame-name">{titleCase(awardee.name)}</div>
            <div className="dash-fame-unit">{awardee.unit ? titleCase(awardee.unit) : ' '}</div>
            <span className="dash-fame-award">{awardee.award_name}</span>
          </article>
        ))}
      </div>
    </Panel>
  )
}

export default function Dashboard() {
  const { can } = useAccess()
  const { data, error } = useApi(getDashboard, { live: DASHBOARD_TOPICS })
  const showMine = can('nominations')

  let body
  if (error) body = <Alert type="error" title={error.message} />
  else if (!data) body = <Card><Skeleton active paragraph={{ rows: 6 }} /></Card>
  else {
    const tiles = [
      <CeremonyTile key="ceremony" cycle={data.cycle} />,
      data.cycle && <TotalNomineesTile key="total" data={data} />,
      data.cycle && showMine && <MyNominationsTile key="mine" cycleId={data.cycle.id} />,
      data.cycle && <EmptyAwardsTile key="empty" categories={data.categories} />,
    ].filter(Boolean)
    const secretariat = data.secretariat
    // While the cycle is at the awarding stage (winners picked, ceremony not yet past), the winners
    // lead the page. Otherwise the Hall of Fame stays at the bottom.
    const hallOfFame = data.hall_of_fame && <HallOfFame hall={data.hall_of_fame} />
    const winnersFirst = data.cycle && data.stage === AWARDING_STAGE

    body = (
      <>
        {winnersFirst && hallOfFame}
        <CycleBanner data={data} />
        <Row gutter={[16, 16]}>
          {tiles.map((tile) => (
            <Col key={tile.key} xs={24} sm={12} xl={24 / tiles.length}>
              {tile}
            </Col>
          ))}
        </Row>
        {data.cycle && (
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={secretariat ? 16 : 24}>
              <NomineesPerAward data={data} />
            </Col>
            {secretariat && (
              <Col xs={24} xl={8}>
                <StatusDonut statuses={secretariat.statuses} />
              </Col>
            )}
          </Row>
        )}
        {data.cycle && secretariat && (
          <Row gutter={[16, 16]}>
            <Col xs={24} lg={12}>
              <NomineesByDivision divisions={secretariat.divisions} />
            </Col>
            <Col xs={24} lg={12}>
              <RecentActivity activity={secretariat.activity} />
            </Col>
          </Row>
        )}
        {!winnersFirst && hallOfFame}
      </>
    )
  }

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of awards and nomination activity." />
      <div className="dash">{body}</div>
    </>
  )
}
