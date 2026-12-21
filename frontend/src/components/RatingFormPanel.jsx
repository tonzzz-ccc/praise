import { useState } from 'react'
import { Alert, Button, Checkbox, Flex, Modal, Tag, Typography } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined, EditOutlined, RollbackOutlined, SendOutlined } from '@ant-design/icons'
import { ratingFormPreviewUrl, ratingFormUrl, recallRatingForm, sendRatingForm, signRatingForm } from '../services/api'
import { formatDateTime } from '../utils/format'
import { PdfButton } from './DocumentPreview'
import './RatingFormPanel.css'

const roleNames = { chair: 'Chairperson', member: 'Member' }

// Runs one action, keeping its loading state and error for the dialog that started it.
function useAction(action, onDone) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const run = async () => {
    setSaving(true)
    setError(null)
    try {
      await action()
      onDone()
    } catch (actionError) {
      setError(actionError.message)
    }
    setSaving(false)
  }
  return { run, saving, error, clearError: () => setError(null) }
}

function SendModal({ group, cycleId, candidates, onCancel, onDone }) {
  const [signatories, setSignatories] = useState(() => candidates.filter((person) => person.suggested).map((person) => person.employee_id))
  const { run, saving, error } = useAction(
    () => sendRatingForm({ cycle_id: cycleId, group_key: group.key, signatories }),
    onDone,
  )
  const unsigned = candidates.filter((person) => signatories.includes(person.employee_id) && !person.has_signature)

  return (
    <Modal
      open
      title={`Send the ${group.awardName} rating form for signature`}
      okText="Send"
      okButtonProps={{ loading: saving, disabled: signatories.length === 0 }}
      onOk={run}
      onCancel={onCancel}
    >
      <Typography.Paragraph type="secondary">
        Each signatory is notified and signs from their own account. They will see the average scores on the form. The
        Members cannot change their ratings for these nominees while the form is out.
      </Typography.Paragraph>
      <Checkbox.Group value={signatories} onChange={setSignatories} style={{ width: '100%' }}>
        <Flex vertical gap={8}>
          {candidates.map((person) => (
            <Checkbox key={person.employee_id} value={person.employee_id}>
              {person.name} <Typography.Text type="secondary">({roleNames[person.role]})</Typography.Text>
            </Checkbox>
          ))}
        </Flex>
      </Checkbox.Group>
      {unsigned.length > 0 && (
        <Alert
          type="warning"
          style={{ marginTop: 16 }}
          title={`No e-signature in EMIS yet: ${unsigned.map((person) => person.name).join(', ')}. They must enroll one in EMIS before they can sign.`}
        />
      )}
      {error && <Alert type="error" title={error} style={{ marginTop: 16 }} />}
    </Modal>
  )
}

function ConfirmModal({ title, okText, danger = false, action, onCancel, onDone, children }) {
  const { run, saving, error } = useAction(action, onDone)
  return (
    <Modal open title={title} okText={okText} okButtonProps={{ loading: saving, danger }} onOk={run} onCancel={onCancel}>
      {children}
      {error && <Alert type="error" title={error} style={{ marginTop: 16 }} />}
    </Modal>
  )
}

// The committee rating form of one award, at the bottom of its Screening card. The Secretariat
// views it, sends it for signature and can recall it; a signatory views and signs it.
// info: this award's entry in rating_forms from the server.
export default function RatingFormPanel({ group, cycleId, info, canManage, onChanged }) {
  const [dialog, setDialog] = useState(null)
  const close = () => setDialog(null)
  const done = () => {
    close()
    onChanged()
  }
  const { form } = info
  const signed = form?.signatories.filter((person) => person.signed_at).length

  return (
    <div className="rating-form-panel">
      <Flex gap={12} align="center" justify="space-between" wrap="wrap">
        <div>
          <Typography.Text strong>Rating form</Typography.Text>{' '}
          <Typography.Text type="secondary">
            {form
              ? form.is_complete
                ? 'Signed by everyone.'
                : `${signed} of ${form.signatories.length} signed. Sent ${formatDateTime(form.sent_at)}.`
              : info.is_ready
                ? 'Ready. Review the form, then send it for signature.'
                : 'Available once every Member who can rate has rated every nominee.'}
          </Typography.Text>
        </div>
        <Flex gap={8} wrap="wrap">
          {(form || info.is_ready) && (
            <PdfButton
              size="small"
              title={`Rating Form · ${group.awardName}`}
              subtitle={form ? 'E-signatures come from EMIS.' : 'Preview. Not yet sent for signature.'}
              fileUrl={form ? ratingFormUrl(form.id) : ratingFormPreviewUrl(cycleId, group.key)}
              downloadUrl={form ? ratingFormUrl(form.id, { download: true }) : ratingFormPreviewUrl(cycleId, group.key, { download: true })}
            >
              View form
            </PdfButton>
          )}
          {canManage && !form && info.is_ready && (
            <Button size="small" type="primary" icon={<SendOutlined />} onClick={() => setDialog('send')}>
              Send for signature
            </Button>
          )}
          {canManage && form && (
            <Button size="small" icon={<RollbackOutlined />} onClick={() => setDialog('recall')}>
              Recall
            </Button>
          )}
          {form?.can_sign && (
            <Button size="small" type="primary" icon={<EditOutlined />} onClick={() => setDialog('sign')}>
              Sign
            </Button>
          )}
        </Flex>
      </Flex>

      {form && (
        <Flex gap={8} wrap="wrap" style={{ marginTop: 8 }}>
          {form.signatories.map((person) => (
            <Tag
              key={person.employee_id}
              style={{ margin: 0 }}
              color={person.signed_at ? 'success' : 'default'}
              icon={person.signed_at ? <CheckCircleOutlined /> : <ClockCircleOutlined />}
              title={person.signed_at ? `Signed ${formatDateTime(person.signed_at)}` : 'Not signed yet'}
            >
              {person.name} ({roleNames[person.role]})
            </Tag>
          ))}
        </Flex>
      )}
      {form?.is_outdated && (
        <Alert
          type="warning"
          style={{ marginTop: 12 }}
          title="The nominees or ratings for this award changed after this form was sent. Recall it and send a new one."
        />
      )}

      {dialog === 'send' && (
        <SendModal group={group} cycleId={cycleId} candidates={info.candidates} onCancel={close} onDone={done} />
      )}
      {dialog === 'sign' && (
        <ConfirmModal
          title={`Sign the ${group.awardName} rating form?`}
          okText="Sign"
          action={() => signRatingForm(form.id)}
          onCancel={close}
          onDone={done}
        >
          <p>Your e-signature from EMIS will be placed on this form, with the date and time. Review the form first; you cannot undo this.</p>
        </ConfirmModal>
      )}
      {dialog === 'recall' && (
        <ConfirmModal
          title={`Recall the ${group.awardName} rating form?`}
          okText="Recall"
          danger
          action={() => recallRatingForm(form.id)}
          onCancel={close}
          onDone={done}
        >
          <p>
            {signed > 0 ? `The ${signed} signature${signed === 1 ? '' : 's'} on it will no longer count. ` : ''}
            If this award is not finalized yet, the Members can change their ratings again. You can then send a new form.
          </p>
        </ConfirmModal>
      )}
    </div>
  )
}
