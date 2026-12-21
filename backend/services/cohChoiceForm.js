// The COH Choice form (client request, 2026-12-21): the same official sheet as the committee rating
// form, listing only the awardee the Chief of Hospital picked. The COH gives no ratings, so the score
// columns stay blank. There is one form for each pick: permanent, COS, section and committee. The COH
// signs each with their EMIS e-signature, which sends it to the Secretariat.
//
// Signing keeps a copy of the awardee (praise_coh_choice_forms.snapshot). Changing a pick voids its
// signed form only, and the COH signs a new one.
const { db } = require('../config/db')
const { getActiveSignature, getEmployee, getOfficialNames, listSections } = require('./emis')
const { DEFAULT_WEIGHTS, HttpError } = require('./nominations')
const { YELLOW, drawPdf, loadUsedSignature } = require('./ratingForm')
const signatureAudit = require('./signatureAudit')

// One form per choice type; a form's form_type is the choice_type of its awardee.
const FORM_LABELS = { section: 'Section', employee: 'Permanent', cos: 'COS', committee: 'Committee' }

function checkFormType(type) {
  if (!Object.hasOwn(FORM_LABELS, type)) throw new HttpError(400, 'Choose which COH Choice form.')
}

// The name of the awardee picked for each form type of a cycle; a type with no pick is left out.
async function loadAwardees(cycleId, connection = db) {
  const [choices] = await connection.query('SELECT * FROM praise_coh_choices WHERE cycle_id = ?', [cycleId])
  const names = await getOfficialNames(choices.map((choice) => choice.employee_id).filter(Boolean))
  const sections = new Map((await listSections()).map((section) => [section.id, section.name]))
  return new Map(
    choices.map((choice) => [
      choice.choice_type,
      choice.committee_name ?? names.get(choice.employee_id)?.name ?? sections.get(choice.section_id) ?? '',
    ]),
  )
}

function buildSnapshot(formType, cycleName, awardeeName) {
  return {
    award_name: `Chief of Hospital Choice Award - ${FORM_LABELS[formType]}`,
    cycle_name: cycleName,
    weights: DEFAULT_WEIGHTS,
    rows: [{ nominee_name: awardeeName }],
  }
}

const PDF_STYLE = { headerColor: YELLOW, nomineeHeading: 'AWARDEES', title: 'COH Choice Form' }

// The forms of a cycle: the awardee picked so far and the signed form, if any.
async function listForms(cycleId) {
  const [forms] = await db.query('SELECT * FROM praise_coh_choice_forms WHERE cycle_id = ? ORDER BY id', [cycleId])
  const awardees = await loadAwardees(cycleId)
  return Object.entries(FORM_LABELS).map(([type, label]) => {
    const mine = forms.filter((form) => form.form_type === type)
    const signed = mine.find((form) => !form.voided_at)
    return {
      form_type: type,
      label,
      awardee_name: awardees.get(type) ?? null,
      // An earlier form was signed, then the pick changed.
      needs_new_signature: !signed && mine.length > 0,
      form: signed ? { id: signed.id, signer_name: signed.signer_name, signed_at: signed.signed_at } : null,
    }
  })
}

const signatureUse = (form) => ({
  signature_id: form.signature_id,
  signature_version: form.signature_version,
  image_hash: form.image_hash,
  signer_id: form.signer_id,
  document_type: 'coh_choice_form',
  document_id: String(form.id),
  document_ref: `COH Choice Form No. ${form.id} - ${form.snapshot.award_name} (${form.snapshot.cycle_name})`,
})

async function getSigner(actor) {
  const official = (await getOfficialNames([actor.id])).get(actor.id)
  const employee = await getEmployee(actor.id)
  return {
    signer_name: official?.name ?? actor.name,
    credentials: official?.credentials ?? null,
    signer_title: employee?.position_title ?? 'Chief of Hospital',
  }
}

const isCoh = (actor) => actor.role_code === 'coh'

// Signs one form and sends it to the Secretariat. Only the Chief of Hospital personally: the Admin
// role, which can otherwise do everything, cannot sign for them. request: { ip, userAgent }.
async function signForm(body, actor, request) {
  const cycleId = Number(body?.cycle_id)
  const formType = String(body?.form_type ?? '')
  checkFormType(formType)
  if (!isCoh(actor)) throw new HttpError(403, 'Only the Chief of Hospital can sign this form.')
  const signature = await getActiveSignature(actor.id)
  if (!signature) throw new HttpError(409, 'You have no e-signature on file in EMIS. Enroll it in EMIS, then sign here.')
  const signer = await getSigner(actor)

  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    // Locked, as in setCohChoice, so a pick cannot change while its form is being signed.
    const [[cycle]] = await connection.query('SELECT id, name FROM praise_award_cycles WHERE id = ? FOR UPDATE', [cycleId])
    if (!cycle) throw new HttpError(404, 'Award cycle not found.')
    const [signed] = await connection.query(
      'SELECT id FROM praise_coh_choice_forms WHERE cycle_id = ? AND form_type = ? AND voided_at IS NULL',
      [cycle.id, formType],
    )
    if (signed.length > 0) throw new HttpError(409, 'You already signed this form. Reload the page.')
    const awardee = (await loadAwardees(cycle.id, connection)).get(formType)
    if (!awardee) throw new HttpError(409, 'Choose an awardee for this form first.')

    const snapshot = buildSnapshot(formType, cycle.name, awardee)
    const form = {
      cycle_id: cycle.id,
      form_type: formType,
      signer_id: actor.id,
      ...signer,
      signature_id: signature.id,
      signature_version: signature.version_number,
      image_hash: signature.image_hash,
    }
    const [result] = await connection.query('INSERT INTO praise_coh_choice_forms SET ?', [{ ...form, snapshot: JSON.stringify(snapshot) }])
    await signatureAudit.recordUse(
      signatureUse({ ...form, id: result.insertId, snapshot }),
      { ...request, actor, action: 'signed' },
      connection,
    )
    await connection.commit()
    return { id: result.insertId, award_name: snapshot.award_name }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

// Called when the COH makes or changes a pick, in the same transaction: the signed form of that
// pick no longer lists the right awardee. The row stays on record.
async function voidForm(connection, cycleId, choiceType) {
  await connection.query('UPDATE praise_coh_choice_forms SET voided_at = NOW() WHERE cycle_id = ? AND form_type = ? AND voided_at IS NULL', [
    cycleId,
    choiceType,
  ])
}

// Before signing: the awardee picked so far over a blank signature line.
async function buildPreview(cycleId, formType, actor) {
  const [[cycle]] = await db.query('SELECT name FROM praise_award_cycles WHERE id = ?', [cycleId])
  if (!cycle) throw new HttpError(404, 'Award cycle not found.')
  checkFormType(formType)
  const awardee = (await loadAwardees(cycleId)).get(formType)
  if (!awardee) throw new HttpError(409, 'No awardee has been chosen for this form yet.')
  const signer = isCoh(actor) ? await getSigner(actor) : { signer_name: '', signer_title: 'Chief of Hospital', credentials: null }
  const person = { name: signer.signer_name, credentials: signer.credentials, title: signer.signer_title }
  return { ...(await drawPdf(buildSnapshot(formType, cycle.name, awardee), [person], PDF_STYLE)), signatureUses: [] }
}

async function buildSignedForm(formId) {
  const [[form]] = await db.query('SELECT * FROM praise_coh_choice_forms WHERE id = ?', [Number(formId) || 0])
  if (!form) throw new HttpError(404, 'COH Choice form not found.')
  if (form.voided_at) throw new HttpError(409, 'The Chief of Hospital changed a selection, so this form no longer counts. Reload the page.')
  const person = {
    name: form.signer_name,
    credentials: form.credentials,
    title: form.signer_title,
    signed_at: form.signed_at,
    signature: await loadUsedSignature(form, form.signer_id, form.signer_name),
  }
  return { ...(await drawPdf(form.snapshot, [person], PDF_STYLE)), signatureUses: [signatureUse(form)] }
}

module.exports = { buildPreview, buildSignedForm, isCoh, listForms, signForm, voidForm }
