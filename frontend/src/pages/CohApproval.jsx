import { useCallback, useState } from 'react'
import { Alert, Button, Card, Flex, Modal, Spin, Table, Tabs, Tag, Typography } from 'antd'
import { SwapOutlined } from '@ant-design/icons'
import { CycleSelect, StageTag, StatusTag } from '../components/AwardingShared'
import { useCycleChoice } from '../hooks/useCycleChoice'
import { formatAverage, formatDate, hasLevels } from '../utils/awarding'
import NominationDetails from '../components/NominationDetails'
import PageHeader from '../components/PageHeader'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { getCohApproval, reopenAward, selectAwardWinner } from '../services/api'
import { useTableScroll } from '../hooks/useTableScroll'

export default function CohApproval() {
  const tableScroll = useTableScroll()
  const { can } = useAccess()
  const canDecide = can('coh_approval.decide')
  const [modal, modalHolder] = Modal.useModal()
  const { cycles, cycleId, setCycleId } = useCycleChoice()
  const [viewingId, setViewingId] = useState(null)
  const [actionError, setActionError] = useState(null)

  const load = useCallback(() => (cycleId ? getCohApproval(cycleId) : Promise.resolve(null)), [cycleId])
  const { data, error, loading, reload } = useApi(load, { live: ['awarding', 'nominations'] })

  function confirmAction({ title, content, okText, action }) {
    modal.confirm({
      title,
      content,
      okText,
      onOk: async () => {
        setActionError(null)
        try {
          await action()
        } catch (actionFailure) {
          setActionError(actionFailure.message)
        }
        reload()
      },
    })
  }

  function pickWinner(award, nomination) {
    const others = award.nominations.filter((row) => row.id !== nomination.id)
    confirmAction({
      title: `Select ${nomination.nominee_name} as the awardee of ${award.award_name}?`,
      content: `${others.length > 0 ? `${others.map((row) => row.nominee_name).join(', ')} will be marked not selected. ` : ''}You can change your selection until the Secretariat records the conferment.`,
      okText: 'Select as awardee',
      action: () => selectAwardWinner(nomination.id),
    })
  }

  function changeSelection(award, winner) {
    confirmAction({
      title: `Change the awardee of ${award.award_name}?`,
      content: `${winner.nominee_name} will no longer be the awardee. All endorsed nominees of this award go back to "To decide" so you can select again.`,
      okText: 'Change selection',
      action: () => reopenAward(winner.id),
    })
  }

  function columnsFor(award) {
    const open = award.stage === 'with_coh'
    return [
      { title: 'Nominee', dataIndex: 'nominee_name' },
      ...(hasLevels(award.nominations) ? [{ title: 'Level', dataIndex: 'tier_label' }] : []),
      { title: 'Screening average', dataIndex: 'average', responsive: ['sm'], render: formatAverage },
      { title: 'Status', dataIndex: 'status', responsive: ['md'], render: (status) => <StatusTag status={status} /> },
      {
        title: 'Actions',
        key: 'actions',
        render: (_, row) => (
          <Flex gap={8} wrap="wrap">
            <Button size="small" onClick={() => setViewingId(row.id)}>
              View qualifications
            </Button>
            {canDecide && open && (
              <Button type="primary" size="small" onClick={() => pickWinner(award, row)}>
                Select as awardee
              </Button>
            )}
          </Flex>
        ),
      },
    ]
  }

  const awardTabs = (data?.awards ?? []).map((award) => {
    const winner = award.nominations.find((row) => row.status === 'awarded')
    return {
      key: String(award.category_id),
      label: (
        <Flex gap={6} align="center">
          {award.award_name}
          {award.stage === 'with_coh' && <Tag color="purple" style={{ margin: 0 }}>To decide</Tag>}
        </Flex>
      ),
      children: (
        <Card
          title={
            <Flex gap={8} align="center" wrap="wrap">
              <span>{award.award_name}</span>
              <StageTag stage={award.stage} />
            </Flex>
          }
        >
          <Flex justify="space-between" align="start" gap={12} wrap="wrap" style={{ marginBottom: 16 }}>
            <Typography.Text type="secondary">
              {winner
                ? `${winner.nominee_name} was selected as the awardee on ${formatDate(winner.coh_decided_at)}.${
                    winner.can_change ? '' : ' The Secretariat has recorded the conferment, so this can no longer be changed.'
                  }`
                : 'Open each nominee\'s qualifications, then select one awardee for this award. The other nominees will be marked not selected.'}
            </Typography.Text>
            {canDecide && winner?.can_change && (
              <Button icon={<SwapOutlined />} onClick={() => changeSelection(award, winner)}>
                Change selection
              </Button>
            )}
          </Flex>
          <Table
            rowKey="id"
            size="middle"
            pagination={false}
            columns={columnsFor(award)}
            dataSource={award.nominations}
            scroll={tableScroll}
          />
        </Card>
      ),
    }
  })

  return (
    <>
      {modalHolder}
      <PageHeader
        title="COH Approval"
        subtitle="Review the nominees the Secretariat endorsed for each award and select one awardee. The COH Choice picks are on their own page."
      />

      <Flex className="page-filters" gap={8} wrap="wrap" style={{ marginBottom: 16 }}>
        <CycleSelect cycles={cycles} cycleId={cycleId} onChange={setCycleId} />
      </Flex>

      {error && <Alert type="error" title={error.message} style={{ marginBottom: 16 }} />}
      {actionError && <Alert type="error" title={actionError} closable onClose={() => setActionError(null)} style={{ marginBottom: 16 }} />}

      {loading && !data ? (
        <Spin />
      ) : !data ? null : (
        <>
          {awardTabs.length === 0 && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              title="No award has been endorsed to you for this cycle yet."
              description={
                <>
                  Each award gets its own tab here, with a Select as awardee button, once the Secretariat endorses its shortlist to you.
                  You will also get a notification.
                  {data.upcoming?.length > 0 && (
                    <ul style={{ margin: '8px 0 0', paddingInlineStart: 20 }}>
                      {data.upcoming.map((award) => (
                        <li key={award.category_id}>
                          <strong>{award.award_name}</strong>:{' '}
                          {award.stage === 'ready'
                            ? 'shortlist ready, waiting for the Secretariat to endorse it to you.'
                            : 'still being screened by the Committee.'}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              }
            />
          )}
          {awardTabs.length > 0 && data.upcoming?.length > 0 && (
            <Alert
              type="info"
              style={{ marginBottom: 16 }}
              title={`Not endorsed to you yet: ${data.upcoming.map((award) => award.award_name).join(', ')}.`}
            />
          )}
          {awardTabs.length > 0 && <Tabs key={cycleId} items={awardTabs} />}
        </>
      )}

      <NominationDetails nominationId={viewingId} onClose={() => setViewingId(null)} />
    </>
  )
}
