import { useCallback, useState } from 'react'
import { Alert, Button, Card, Col, Descriptions, Form, Input, Modal, Row, Select, Spin, Tag, Typography } from 'antd'
import { CycleSelect } from '../components/AwardingShared'
import PageHeader from '../components/PageHeader'
import { useAccess } from '../hooks/useAccess'
import { useApi } from '../hooks/useApi'
import { useCycleChoice } from '../hooks/useCycleChoice'
import { getCohChoices, listCohChoiceCandidates, saveCohChoice } from '../services/api'
import { formatDate } from '../utils/awarding'

// The COH Choice award: the Chief of Hospital picks one section (any), one permanent and one COS
// employee with 3+ years in the center (need not have been nominated), and one committee of the
// center. Certificate only, no plaque or grant. 'employee' is the permanent employee pick.
const choiceTypes = {
  section: { title: 'COH Choice - Section', field: 'section_id', label: 'Section', placeholder: 'Choose a section' },
  employee: { title: 'COH Choice - Permanent Employee', field: 'employee_id', label: 'Employee', placeholder: 'Choose a permanent employee', pool: 'employees', status: 'permanent' },
  cos: { title: 'COH Choice - Contract of Service (COS)', field: 'employee_id', label: 'Employee', placeholder: 'Choose a COS employee', pool: 'cos_employees', status: 'COS' },
  committee: { title: 'COH Choice - Committee', field: 'committee_name', label: 'Committee', placeholder: 'Enter the name of the committee' },
}

function employeeOptions(list) {
  return (list ?? []).map((employee) => ({
    value: employee.id,
    label: `${employee.name}${employee.section_name ? ` · ${employee.section_name}` : ''} · ${
      employee.years_of_service === null ? 'service needs checking' : `${employee.years_of_service} yrs`
    }`,
  }))
}

function choiceHint(type, candidates) {
  if (type === 'section') return 'Any section can be chosen.'
  if (type === 'committee') return 'Any committee of the center. Type its name and, if you like, list its members so they are notified and receive the certificate.'
  return `Active ${choiceTypes[type].status} employees with at least ${candidates?.min_years ?? 3} years in the center. Employees with no service record in EMIS yet are listed as "service needs checking".`
}

function ChoiceCard({ type, choice, candidates, canDecide, onChoose }) {
  const [form] = Form.useForm()
  const { title, field, label, placeholder, pool } = choiceTypes[type]

  if (choice) {
    return (
      <Card title={title} extra={<Tag color="green">Chosen</Tag>} style={{ height: '100%' }}>
        <Descriptions
          column={1}
          size="small"
          items={[
            { key: 'awardee', label, children: <strong>{choice.awardee_name}</strong> },
            ...(type === 'committee'
              ? [
                  {
                    key: 'members',
                    label: 'Members',
                    children: choice.committee_members.length > 0 ? choice.committee_members.map((member) => member.name).join(', ') : '—',
                  },
                ]
              : []),
            { key: 'chosen', label: 'Chosen on', children: formatDate(choice.chosen_at) },
            { key: 'remarks', label: 'Remarks', children: choice.remarks || '—' },
            { key: 'conferred', label: 'Conferred on', children: formatDate(choice.conferment_date) },
          ]}
        />
      </Card>
    )
  }

  const options =
    type === 'section'
      ? (candidates?.sections ?? []).map((section) => ({
          value: section.id,
          label: section.division_name ? `${section.name} (${section.division_name})` : section.name,
        }))
      : type === 'committee'
        ? (candidates?.all_employees ?? []).map((employee) => ({
            value: employee.id,
            label: employee.section_name ? `${employee.name} · ${employee.section_name}` : employee.name,
          }))
        : employeeOptions(candidates?.[pool])

  return (
    <Card title={title} style={{ height: '100%' }}>
      <Typography.Paragraph type="secondary">
        {choiceHint(type, candidates)}
      </Typography.Paragraph>
      {canDecide ? (
        <Form form={form} layout="vertical" onFinish={(values) => onChoose(type, values, options)}>
          {type === 'committee' ? (
            <>
              <Form.Item name={field} label={label} rules={[{ required: true, whitespace: true, message: placeholder }]}>
                <Input maxLength={255} placeholder="e.g. Infection Prevention and Control Committee" />
              </Form.Item>
              <Form.Item name="committee_members" label="Members (optional)">
                <Select mode="multiple" showSearch optionFilterProp="label" placeholder="Choose the committee's members" options={options} loading={!candidates} />
              </Form.Item>
            </>
          ) : (
            <Form.Item name={field} label={label} rules={[{ required: true, message: placeholder }]}>
              <Select showSearch optionFilterProp="label" placeholder={placeholder} options={options} loading={!candidates} />
            </Form.Item>
          )}
          <Form.Item name="remarks" label="Remarks">
            <Input.TextArea rows={2} maxLength={2000} placeholder="Optional reason for this choice" />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            Choose
          </Button>
        </Form>
      ) : (
        <Typography.Text type="secondary">Not chosen yet.</Typography.Text>
      )}
    </Card>
  )
}

export default function CohChoice() {
  const { can } = useAccess()
  const canDecide = can('coh_choice.decide')
  const [modal, modalHolder] = Modal.useModal()
  const { cycles, cycleId, setCycleId } = useCycleChoice()
  const [actionError, setActionError] = useState(null)

  const load = useCallback(() => (cycleId ? getCohChoices(cycleId) : Promise.resolve(null)), [cycleId])
  const { data, error, loading, reload } = useApi(load, { live: ['awarding'] })
  const loadCandidates = useCallback(() => (canDecide ? listCohChoiceCandidates() : Promise.resolve(null)), [canDecide])
  const { data: candidates } = useApi(loadCandidates, { live: ['awarding'] })

  function choose(type, values, options) {
    const field = choiceTypes[type].field
    const name = type === 'committee' ? values[field].trim() : (options.find((option) => option.value === values[field])?.label ?? '').split(' · ')[0]
    modal.confirm({
      title: `Choose ${name} as ${choiceTypes[type].title}?`,
      content: 'This is final for this cycle.',
      okText: 'Choose',
      onOk: async () => {
        setActionError(null)
        try {
          await saveCohChoice({ cycle_id: cycleId, choice_type: type, ...values })
        } catch (saveError) {
          setActionError(saveError.message)
        }
        reload()
      },
    })
  }

  return (
    <>
      {modalHolder}
      <PageHeader
        title="COH Choice"
        subtitle="The Chief of Hospital picks one section, one permanent employee, one COS employee and one committee for the COH Choice award. It comes with a certificate only."
      />

      <div className="page-filters" style={{ marginBottom: 16 }}>
        <CycleSelect cycles={cycles} cycleId={cycleId} onChange={setCycleId} />
      </div>

      {error && <Alert type="error" title={error.message} style={{ marginBottom: 16 }} />}
      {actionError && <Alert type="error" title={actionError} closable onClose={() => setActionError(null)} style={{ marginBottom: 16 }} />}

      {loading && !data ? (
        <Spin />
      ) : (
        data && (
          <Row gutter={[16, 16]}>
            {Object.keys(choiceTypes).map((type) => (
              <Col key={type} xs={24} lg={12}>
                <ChoiceCard type={type} choice={data.coh_choices[type]} candidates={candidates} canDecide={canDecide} onChoose={choose} />
              </Col>
            ))}
          </Row>
        )
      )}
    </>
  )
}
