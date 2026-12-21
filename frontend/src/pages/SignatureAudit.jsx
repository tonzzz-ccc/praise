import { useCallback, useState } from 'react'
import { Alert, Button, DatePicker, Flex, Input, Select, Table, Tag, Tooltip, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import PageHeader from '../components/PageHeader'
import { useApi } from '../hooks/useApi'
import { useTableScroll } from '../hooks/useTableScroll'
import { listSignatureAudit } from '../services/api'
import { formatDateTime } from '../utils/format'

const actionTags = {
  viewed: { color: 'blue', label: 'Viewed' },
  downloaded: { color: 'purple', label: 'Downloaded' },
  signed: { color: 'green', label: 'Signed' },
}

// System Settings > E-signature Audit Trail: every time PRAISE put an employee's EMIS e-signature
// on a document (the nomination form, the committee rating form and the COH Choice form), who opened it, and from where. Read only.
export default function SignatureAudit() {
  const tableScroll = useTableScroll()
  const [filters, setFilters] = useState({ page: 1, page_size: 25, q: '', from: null, to: null, action: null })
  const [search, setSearch] = useState('')

  const load = useCallback(() => listSignatureAudit(filters), [filters])
  const { data, error, loading, reload } = useApi(load)
  const update = (changes) => setFilters((current) => ({ ...current, page: 1, ...changes }))

  const columns = [
    { title: 'Date and time', dataIndex: 'used_at', width: 200, render: formatDateTime },
    {
      title: 'Signature of',
      key: 'signer',
      render: (_, row) => (
        <Flex vertical>
          <Typography.Text strong>{row.signer_name}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Version {row.signature_version ?? '—'}
            {row.image_hash && (
              <Tooltip title={`Image fingerprint (SHA-256): ${row.image_hash}`}>
                {' '}
                · <span style={{ fontFamily: 'monospace' }}>{row.image_hash.slice(0, 10)}…</span>
              </Tooltip>
            )}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: 'Used on',
      key: 'document',
      render: (_, row) => (
        <Flex vertical>
          <span>{row.document_ref ?? row.document_id}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {row.document_label}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: 'Action',
      dataIndex: 'action',
      width: 120,
      render: (action) => <Tag color={actionTags[action]?.color}>{actionTags[action]?.label ?? action}</Tag>,
    },
    { title: 'Opened or signed by', dataIndex: 'performed_by_name', responsive: ['md'] },
    {
      title: 'Computer',
      key: 'device',
      responsive: ['lg'],
      render: (_, row) =>
        row.ip_address ? (
          <Tooltip title={row.user_agent}>
            <span>{row.ip_address}</span>
          </Tooltip>
        ) : (
          '—'
        ),
    },
  ]

  return (
    <>
      <PageHeader
        title="E-signature Audit Trail"
        subtitle="Every time PRAISE puts an employee's EMIS e-signature on a document, such as the nomination form or the committee rating form, with who opened or signed it and when. Entries cannot be changed or deleted."
        extra={
          <Button icon={<ReloadOutlined />} onClick={reload}>
            Refresh
          </Button>
        }
      />

      <Flex className="page-filters" gap={8} wrap="wrap" style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          placeholder="Search signer, opened by or document"
          style={{ width: 320, maxWidth: '100%' }}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            if (!event.target.value) update({ q: '' })
          }}
          onSearch={(value) => update({ q: value.trim() })}
        />
        <DatePicker.RangePicker
          allowEmpty={[true, true]}
          onChange={(dates) =>
            update({ from: dates?.[0]?.format('YYYY-MM-DD') ?? null, to: dates?.[1]?.format('YYYY-MM-DD') ?? null })
          }
        />
        <Select
          allowClear
          placeholder="Any action"
          style={{ width: 160 }}
          value={filters.action}
          onChange={(action) => update({ action: action ?? null })}
          options={Object.entries(actionTags).map(([value, { label }]) => ({ value, label }))}
        />
      </Flex>

      {error && <Alert type="error" title={error.message} style={{ marginBottom: 16 }} />}

      <Table
        rowKey="id"
        size="middle"
        columns={columns}
        dataSource={data?.rows ?? []}
        loading={loading}
        scroll={tableScroll}
        locale={{ emptyText: 'No e-signature has been used yet.' }}
        pagination={{
          current: filters.page,
          pageSize: filters.page_size,
          total: data?.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [25, 50, 100],
          showTotal: (total) => `${total} ${total === 1 ? 'entry' : 'entries'}`,
          onChange: (page, pageSize) => setFilters((current) => ({ ...current, page, page_size: pageSize })),
        }}
      />
    </>
  )
}
