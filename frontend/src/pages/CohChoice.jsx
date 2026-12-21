import { useCallback, useState } from 'react'
import { Alert, Button, Card, Col, Descriptions, Flex, Form, Input, Modal, Row, Select, Spin, Tag, Typography } from 'antd'
import { SwapOutlined } from '@ant-design/icons'
import { CycleSelect } from '../components/AwardingShared'
import CohChoiceForms from '../components/CohChoiceForms'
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
  if (type === 'committee') return 'Any committee of the center. Type its name.'
  return `Active ${choiceTypes[type].status} employees with at least ${candidates?.min_years ?? 3} years in the center. Employees with no service record in EMIS yet are listed as "service needs checking".`
}

function ChoiceCard({ type, choice, candidates, canDecide, onChoose }) {
  const [form] = Form.useForm()
  const { title, field, label, placeholder, pool } = choiceTypes[type]
  // Change of mind: the COH can replace a pick until the Secretariat records its conferment.
  const [changing, setChanging] = useState(false)

  if (choice && !changing) {
    return (
      <Card title={title} extra={<Tag color="green">Chosen</Tag>} style={{ height: '100%' }}>
        <Descriptions
          column={1}
          size="small"
          items={[
            { key: 'awardee', label, children: <strong>{choice.awardee_name}</strong> },
            { key: 'chosen', label: 'Chosen on', children: formatDate(choice.chosen_at) },
            { key: 'conferred', label: 'Conferred on', children: formatDate(choice.conferment_date) },
          ]}
        />
        {canDecide &&
          (choice.can_change ? (
            <Button icon={<SwapOutlined />} style={{ marginTop: 16 }} onClick={() => setChanging(true)}>
              Change selection
            </Button>
          ) : (
            <Typography.Paragraph type="secondary" style={{ margin: '16px 0 0' }}>
              The Secretariat has recorded the conferment, so this can no longer be changed.
            </Typography.Paragraph>
          ))}
      </Card>
    )
  }

  const options =
    type === 'section'
      ? (candidates?.sections ?? []).map((section) => ({
          value: section.id,
          label: section.division_name ? `${section.name} (${section.division_name})` : section.name,
        }))
      : employeeOptions(candidates?.[pool])

  return (
    <Card title={title} extra={changing && <Tag color="orange">Changing</Tag>} style={{ height: '100%' }}>
      <Typography.Paragraph type="secondary">
        {changing && (
          <>
            Now chosen: <strong>{choice?.awardee_name}</strong>. Pick the replacement below.{' '}
          </>
        )}
        {choiceHint(type, candidates)}
      </Typography.Paragraph>
      {canDecide ? (
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => onChoose(type, values, options, changing ? () => setChanging(false) : null)}
        >
          {type === 'committee' ? (
            <Form.Item name={field} label={label} rules={[{ required: true, whitespace: true, message: placeholder }]}>
              <Input maxLength={255} placeholder="e.g. Infection Prevention and Control Committee" />
            </Form.Item>
          ) : (
            <Form.Item name={field} label={label} rules={[{ required: true, message: placeholder }]}>
              <Select showSearch optionFilterProp="label" placeholder={placeholder} options={options} loading={!candidates} />
            </Form.Item>
          )}
          <Flex gap={8}>
            <Button type="primary" htmlType="submit">
              {changing ? 'Save new selection' : 'Choose'}
            </Button>
            {changing && <Button onClick={() => setChanging(false)}>Cancel</Button>}
          </Flex>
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

  // onReplaced is set when changing an earlier pick; it closes the card's change form on success.
  function choose(type, values, options, onReplaced) {
    const field = choiceTypes[type].field
    const name = type === 'committee' ? values[field].trim() : (options.find((option) => option.value === values[field])?.label ?? '').split(' · ')[0]
    const isSigned = data.coh_choice_forms.some((item) => item.form && item.form_type === type)
    modal.confirm({
      title: onReplaced ? `Change ${choiceTypes[type].title} to ${name}?` : `Choose ${name} as ${choiceTypes[type].title}?`,
      content: `You can change it until the Secretariat records the conferment.${
        isSigned ? ' The form you signed for this selection will no longer count, and you will need to sign a new one.' : ''
      }`,
      okText: onReplaced ? 'Change selection' : 'Choose',
      onOk: async () => {
        setActionError(null)
        try {
          await saveCohChoice({ cycle_id: cycleId, choice_type: type, ...values, replace: Boolean(onReplaced) })
          onReplaced?.()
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
            <Col span={24}>
              <Card title="Forms for the Secretariat">
                <CohChoiceForms
                  forms={data.coh_choice_forms}
                  cycleId={cycleId}
                  canPreview
                  canSign={data.can_sign_forms}
                  onSigned={reload}
                />
              </Card>
            </Col>
          </Row>
        )
      )}
    </>
  )
}
