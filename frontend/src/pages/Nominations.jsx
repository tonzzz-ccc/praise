import { useEffect, useState } from 'react'
import { Alert, Avatar, Button, Empty, Grid, Input, message, Popconfirm, Segmented, Select, Table, Tag, Tooltip } from 'antd'
import { DeleteOutlined, EditOutlined, EyeOutlined, PlusOutlined, SearchOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons'
import { Link, useLocation } from 'react-router-dom'
import NominationDetails from '../components/NominationDetails'
import PageHeader from '../components/PageHeader'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { deleteDraft, listCategories, listCycles, listMyNominations } from '../services/api'
import { formatShortDate } from '../utils/format'
import { getStatus, nominationCriteria } from '../utils/nominations'
import './AwardCategories.css'
import './Nominations.css'

// Status tabs, each with a count. "Other" statuses (shortlisted, awarded, …) only show under All.
const statusTabs = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'validated', label: 'Validated' },
  { value: 'disqualified', label: 'Disqualified' },
]


const initials = (name) =>
  (name ?? '?')
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()

function StatusTag({ value }) {
  const status = getStatus(value) ?? { label: value, color: 'default' }
  return (
    <Tag color={status.color} className="nomination-card-status">
      {status.label}
    </Tag>
  )
}

// One row per nomination, laid out like the EMIS Service Request table: the award with the
// nominee under it, type, date, who nominated, status, and the actions on the right.
function NominationsTable({ rows, loading, canContinue, onView, onDelete, screens }) {
  const total = nominationCriteria.length

  const columns = [
    {
      title: 'No.',
      dataIndex: 'id',
      width: 70,
      responsive: ['sm'],
      render: (id) => <span className="nominations-no">{id}</span>,
    },
    {
      title: 'Award and nominee',
      key: 'award',
      render: (_, nomination) => {
        const isSection = Boolean(nomination.section_id)
        return (
          <div className="nominations-award">
            <Avatar size={32} icon={isSection ? <TeamOutlined /> : undefined} className="nomination-card-avatar">
              {isSection ? null : initials(nomination.nominee_name)}
            </Avatar>
            <div style={{ minWidth: 0 }}>
              <div className="nominations-award-name">{nomination.award_name}</div>
              <div className="nominations-award-sub">
                {nomination.nominee_name ?? 'No nominee yet'}
                {nomination.cycle_name && <> · {nomination.cycle_name}</>}
              </div>
              {/* Phones hide the Status column, so the status shows here instead. */}
              {screens.sm === false && <StatusTag value={nomination.status} />}
            </div>
          </div>
        )
      },
    },
    {
      title: 'Type',
      key: 'type',
      width: 130,
      responsive: ['lg'],
      render: (_, nomination) =>
        nomination.section_id ? (
          <span className="nominations-muted">
            <TeamOutlined /> Section
          </span>
        ) : (
          <span className="nominations-muted">
            <UserOutlined /> Individual
          </span>
        ),
    },
    {
      title: 'Date',
      key: 'date',
      width: 170,
      responsive: ['md'],
      render: (_, nomination) => {
        if (nomination.status !== 'draft') {
          return (
            <>
              <div className="nomination-card-date">{formatShortDate(nomination.submitted_at)}</div>
              <div className="nominations-small">Submitted</div>
            </>
          )
        }
        const documented = nomination.documented_criteria ?? 0
        return (
          <Tooltip title="Each criterion needs at least one supporting document before submitting.">
            <div className="nomination-card-progress">
              <div className="nomination-card-progress-track">
                <div style={{ width: `${(documented / total) * 100}%` }} />
              </div>
              <span>
                {documented}/{total}
              </span>
            </div>
            <div className="nominations-small">Saved {formatShortDate(nomination.updated_at)}</div>
          </Tooltip>
        )
      },
    },
    {
      title: 'Nominated by',
      dataIndex: 'nominator_display_name',
      responsive: ['xl'],
      render: (name) => <span className="nominations-muted">{name ?? '—'}</span>,
    },
    {
      title: 'Status',
      dataIndex: 'status',
      width: 160,
      responsive: ['sm'],
      render: (value) => <StatusTag value={value} />,
    },
    {
      title: 'Action',
      key: 'action',
      align: 'right',
      width: screens.sm === false ? 90 : 230,
      render: (_, nomination) => (
        <span className="nomination-card-actions">
          <Button size="small" icon={<EyeOutlined />} onClick={() => onView(nomination.id)} aria-label={`View No. ${nomination.id}`}>
            {screens.sm === false ? null : 'View'}
          </Button>
          {nomination.status === 'draft' && canContinue && (
            <>
              <Link to={`/nominations/${nomination.id}/edit`}>
                <Button size="small" type="primary" icon={<EditOutlined />} aria-label={`Continue No. ${nomination.id}`}>
                  {screens.sm === false ? null : 'Continue'}
                </Button>
              </Link>
              <Popconfirm
                title="Delete this draft?"
                description="The draft and its attached files are removed for good."
                okText="Delete"
                okButtonProps={{ danger: true }}
                onConfirm={() => onDelete(nomination)}
              >
                <Button size="small" danger icon={<DeleteOutlined />} aria-label={`Delete draft No. ${nomination.id}`} />
              </Popconfirm>
            </>
          )}
        </span>
      ),
    },
  ]

  return (
    <Table
      className="nominations-table"
      rowKey="id"
      columns={columns}
      dataSource={rows}
      loading={loading}
      size="middle"
      // Wide screens fit every column and phones show only two, so text wraps; tablets scroll
      // sideways instead of squeezing the columns.
      scroll={screens.xl || screens.sm === false ? undefined : { x: 'max-content' }}
      pagination={{
        pageSize: 10,
        hideOnSinglePage: false,
        showSizeChanger: false,
        showTotal: (count, [from, to]) => (
          <span className="nominations-small">
            <strong>
              {from}–{to}
            </strong>{' '}
            of <strong>{count}</strong>
          </span>
        ),
      }}
    />
  )
}

export default function Nominations() {
  const { can } = useAccess()
  const [tab, setTab] = useState('all')
  const [search, setSearch] = useState('')
  const [cycleId, setCycleId] = useState()
  const [categoryId, setCategoryId] = useState()
  const [selectedId, setSelectedId] = useState(null)

  const [messageApi, messageHolder] = message.useMessage()
  const location = useLocation()
  const screens = Grid.useBreakpoint()

  // A draft deleted from its edit page comes back here to confirm it. The state is then cleared
  // without a re-render, so a page refresh does not show the message again.
  const deletedDraft = location.state?.deletedDraft
  useEffect(() => {
    if (!deletedDraft) return
    // The key keeps it to one message even when the effect runs twice (React's development mode).
    messageApi.success({ key: `deleted-draft-${deletedDraft}`, content: `Draft No. ${deletedDraft} deleted.` })
    window.history.replaceState({ ...window.history.state, usr: null }, '')
  }, [deletedDraft, messageApi])
  const { data: nominations, error, loading, reload } = useApi(listMyNominations, { live: ['nominations', 'awarding'] })

  async function removeDraft(nomination) {
    try {
      await deleteDraft(nomination.id)
      messageApi.success(`Draft No. ${nomination.id} deleted.`)
    } catch (deleteError) {
      messageApi.error(deleteError.message)
    }
    reload()
  }
  const { data: cycles } = useApi(listCycles, { live: ['cycles'] })
  const { data: categories } = useApi(listCategories, { live: ['categories'] })

  const query = search.trim().toLowerCase()
  // Search and the cycle/award filters apply first, so each tab's count matches what it would show.
  const filtered = (nominations ?? []).filter(
    (nomination) =>
      (!cycleId || nomination.cycle_id === cycleId) &&
      (!categoryId || nomination.category_id === categoryId) &&
      (!query ||
        [nomination.award_name, nomination.nominee_name, nomination.nominator_display_name, String(nomination.id)].some(
          (value) => value?.toLowerCase().includes(query),
        )),
  )
  const countFor = (value) => (value === 'all' ? filtered.length : filtered.filter((item) => item.status === value).length)
  const rows = tab === 'all' ? filtered : filtered.filter((nomination) => nomination.status === tab)
  const canCreate = can('nominations.create')

  return (
    <>
      {messageHolder}
      <PageHeader
        title="Nominations"
        subtitle="Nominations you have entered, with their award, nominee and status."
        extra={
          canCreate && (
            <Link to="/nominations/new">
              <Button type="primary" icon={<PlusOutlined />}>
                New Nomination
              </Button>
            </Link>
          )
        }
      />

      {error && <Alert type="error" title={error.message} style={{ marginBottom: 16 }} />}

      <div className="award-toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Search award, nominee or no."
          aria-label="Search nominations"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="award-toolbar-search"
        />
        {/* Phones get a dropdown, since five tabs do not fit across. */}
        {screens.sm === false ? (
          <Select
            aria-label="Filter by status"
            value={tab}
            onChange={setTab}
            options={statusTabs.map(({ value, label }) => ({ value, label: `${label} (${countFor(value)})` }))}
            className="nominations-filter"
          />
        ) : (
          <div className="nominations-tabs">
            <Segmented
              value={tab}
              onChange={setTab}
              options={statusTabs.map(({ value, label }) => ({
                value,
                label: (
                  <span className="nominations-tab">
                    {label} <span className="nominations-tab-count">{countFor(value)}</span>
                  </span>
                ),
              }))}
            />
          </div>
        )}
        <Select
          allowClear
          aria-label="Filter by cycle"
          placeholder="All cycles"
          value={cycleId}
          onChange={setCycleId}
          options={(cycles ?? []).map((cycle) => ({ value: cycle.id, label: cycle.name }))}
          className="nominations-filter"
        />
        <Select
          allowClear
          aria-label="Filter by award"
          placeholder="All awards"
          value={categoryId}
          onChange={setCategoryId}
          options={(categories ?? []).map((category) => ({ value: category.id, label: category.name }))}
          className="nominations-filter"
        />
        <span className="award-toolbar-count">
          {rows.length} of {(nominations ?? []).length} nominations
        </span>
      </div>

      {nominations && rows.length === 0 ? (
        <div className="nominations-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={nominations.length === 0 ? "You haven't entered any nominations yet." : 'No nominations match these filters.'}
          >
            {nominations.length === 0 && canCreate && (
              <Link to="/nominations/new">
                <Button type="primary" icon={<UserOutlined />}>
                  Start your first nomination
                </Button>
              </Link>
            )}
          </Empty>
        </div>
      ) : (
        <NominationsTable
          rows={rows}
          loading={!nominations && loading}
          canContinue={canCreate}
          onView={setSelectedId}
          onDelete={removeDraft}
          screens={screens}
        />
      )}

      <NominationDetails nominationId={selectedId} onClose={() => setSelectedId(null)} />
    </>
  )
}
