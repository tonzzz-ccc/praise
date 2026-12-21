import { useState } from 'react'
import { Alert, Button, Flex, Modal, Tag, Typography } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined, EditOutlined } from '@ant-design/icons'
import { cohChoiceFormPreviewUrl, cohChoiceFormUrl, signCohChoiceForm } from '../services/api'
import { formatDateTime } from '../utils/format'
import { PdfButton } from './DocumentPreview'

function SignModal({ item, cycleId, onCancel, onDone }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function sign() {
    setSaving(true)
    setError(null)
    try {
      await signCohChoiceForm({ cycle_id: cycleId, form_type: item.form_type })
      onDone()
    } catch (signError) {
      setError(signError.message)
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={`Sign the COH Choice - ${item.label} form?`}
      okText="Sign and send"
      okButtonProps={{ loading: saving }}
      onOk={sign}
      onCancel={onCancel}
    >
      <p>
        Awardee on this form: <strong>{item.awardee_name}</strong>.
      </p>
      <p>Your e-signature from EMIS will be placed on the form, and it will be sent to the Secretariat.</p>
      {error && <Alert type="error" title={error} />}
    </Modal>
  )
}

function statusText({ form, awardee_name: awardee, needs_new_signature: needsNew }) {
  if (form) return `Signed by ${form.signer_name}, ${formatDateTime(form.signed_at)}. Sent to the Secretariat.`
  if (!awardee) return 'No awardee chosen yet.'
  if (needsNew) return 'The selection changed after signing. The Chief of Hospital needs to sign a new form.'
  return 'Waiting for the Chief of Hospital to sign.'
}

// The COH Choice forms, one for each pick (permanent, COS, section, committee), and their status. The Chief of Hospital
// previews and signs them on the COH Choice page; the Secretariat opens the signed ones on
// Endorsement and Conferment.
export default function CohChoiceForms({ forms, cycleId, canPreview = false, canSign = false, onSigned }) {
  const [signing, setSigning] = useState(null)

  return (
    <Flex vertical gap={16}>
      {forms.map((item) => {
        const { form, awardee_name: awardee } = item
        const isOpen = !form && Boolean(awardee)
        return (
          <Flex key={item.form_type} gap={12} align="center" justify="space-between" wrap="wrap">
            <div>
              <Flex gap={8} align="center" wrap="wrap">
                <Typography.Text strong>COH Choice - {item.label}</Typography.Text>
                {form && (
                  <Tag color="success" icon={<CheckCircleOutlined />} style={{ margin: 0 }}>
                    Signed
                  </Tag>
                )}
                {isOpen && (
                  <Tag color="warning" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>
                    Not signed
                  </Tag>
                )}
              </Flex>
              {awardee && <div>{awardee}</div>}
              <Typography.Text type="secondary">{statusText(item)}</Typography.Text>
            </div>
            <Flex gap={8} wrap="wrap">
              {(form || (canPreview && isOpen)) && (
                <PdfButton
                  title={`COH Choice Form - ${item.label}`}
                  subtitle={form ? 'The e-signature comes from EMIS.' : 'Preview. Not signed yet.'}
                  fileUrl={form ? cohChoiceFormUrl(form.id) : cohChoiceFormPreviewUrl(cycleId, item.form_type)}
                  downloadUrl={
                    form
                      ? cohChoiceFormUrl(form.id, { download: true })
                      : cohChoiceFormPreviewUrl(cycleId, item.form_type, { download: true })
                  }
                >
                  View form
                </PdfButton>
              )}
              {canSign && isOpen && (
                <Button type="primary" icon={<EditOutlined />} onClick={() => setSigning(item)}>
                  Sign and send to Secretariat
                </Button>
              )}
            </Flex>
          </Flex>
        )
      })}
      {signing && (
        <SignModal
          item={signing}
          cycleId={cycleId}
          onCancel={() => setSigning(null)}
          onDone={() => {
            setSigning(null)
            onSigned()
          }}
        />
      )}
    </Flex>
  )
}
