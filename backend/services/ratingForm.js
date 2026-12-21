// The committee rating form (client request, 2026-12-21): the official MTRC sheet with every
// nominee's average per criterion and total, one per award (and grant level). It can be built once
// the Members have finished rating. The Secretariat sends it to the signatories they choose, and
// each one signs from their own account with their EMIS e-signature.
//
// Sending freezes the numbers (praise_rating_forms.snapshot) and locks those ratings
// (screening.js), so nobody's signature ends up on figures that changed later. To change
// something, the Secretariat recalls the form, which voids its signatures, and sends a new one.
const fs = require('node:fs')
const path = require('node:path')
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib')
const { db } = require('../config/db')
const { getActiveSignature, getOfficialNames, getSignatureVersion, listSignatureOwners } = require('./emis')
const { makeSafe, wrap } = require('./nominationForm')
const { CRITERIA_KEYS, HttpError, conflictKey, listAwardConflicts } = require('./nominations')
const { average, listScreening } = require('./screening')
const signatureAudit = require('./signatureAudit')

const ROLE_TITLES = { chair: 'PRAISE Chairperson', member: 'PRAISE Member' }
// Who signs, in the order on the form: the Members, then the Chairperson. The Secretariat seats send
// the form but do not sign it (client request, 2026-12-21).
const SIGNING_ROLES = ['member', 'chair']

// ---------------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------------

// screening: what listScreening returns for someone who can see results.
const groupRows = (screening, key) => screening.nominations.filter((nomination) => nomination.group_key === key)
const isReady = (rows) => rows.length > 0 && rows.every((row) => row.is_fully_rated)

// The numbers on the form, as stored when it is sent.
async function buildSnapshot(screening, rows) {
  const names = await getOfficialNames(rows.map((row) => row.employee_id).filter(Boolean))
  return {
    award_name: rows[0].award_name,
    cycle_name: screening.cycle.name,
    weights: rows[0].weights,
    rows: rows.map((row) => ({
      nomination_id: row.id,
      nominee_name: names.get(row.employee_id)?.name ?? row.nominee_name,
      criteria: Object.fromEntries(
        CRITERIA_KEYS.map((criterion) => [
          criterion,
          average(row.scores.map((score) => (Number(score.scores[criterion]) / screening.rating_max) * row.weights[criterion])),
        ]),
      ),
      total: row.average,
    })),
  }
}

// Whether the ratings no longer match the sent form (a nominee validated later is not on it, for
// example).
function isOutdated(snapshot, rows) {
  const now = new Map(rows.map((row) => [row.id, row.average]))
  return now.size !== snapshot.rows.length || snapshot.rows.some((row) => now.get(row.nomination_id) !== row.total)
}

// The active seats that can sign.
async function loadSeats(cycleId) {
  const [seats] = await db.query(
    "SELECT id, employee_id, role FROM praise_committee_members WHERE cycle_id = ? AND status = 'active' AND role IN (?) ORDER BY FIELD(role, ?), id",
    [cycleId, SIGNING_ROLES, SIGNING_ROLES],
  )
  const names = await getOfficialNames(seats.map((seat) => seat.employee_id))
  return seats.map((seat) => ({
    ...seat,
    name: names.get(seat.employee_id)?.name ?? seat.employee_id,
    credentials: names.get(seat.employee_id)?.credentials ?? null,
  }))
}

// Who may sign an award's form: every active Member and the Chairperson, if not excluded from that award. Suggested: the
// Members who rated, and the Chairperson.
function candidatesFor(cycleId, rows, seats, conflicts) {
  const raters = new Set(rows.flatMap((row) => row.scores.map((score) => score.committee_member_id)))
  return seats
    .filter((seat) => !conflicts.has(conflictKey(cycleId, rows[0].category_id, seat.employee_id)))
    .map((seat) => ({ ...seat, suggested: seat.role === 'chair' || raters.has(seat.id) }))
}

async function loadSignatories(formIds) {
  if (formIds.length === 0) return []
  const [rows] = await db.query('SELECT * FROM praise_rating_form_signatories WHERE form_id IN (?) ORDER BY form_id, position', [formIds])
  return rows
}

// For the Screening page: per award, the form in circulation. The Secretariat also gets whether the
// award is ready and who can sign; anyone else sees only the forms they were asked to sign.
async function listRatingForms(screening, actor, canSeeResults) {
  const cycleId = screening.cycle.id
  const [forms] = await db.query('SELECT * FROM praise_rating_forms WHERE cycle_id = ? AND recalled_at IS NULL', [cycleId])
  const signatories = await loadSignatories(forms.map((form) => form.id))

  const describe = (form) => {
    const people = signatories.filter((person) => person.form_id === form.id)
    return {
      id: form.id,
      sent_at: form.sent_at,
      is_complete: people.every((person) => person.signed_at),
      can_sign: people.some((person) => person.employee_id === actor.id && !person.signed_at),
      signatories: people.map((person) => ({
        employee_id: person.employee_id,
        name: person.signatory_name,
        role: person.role,
        signed_at: person.signed_at,
      })),
    }
  }

  if (!canSeeResults) {
    return forms
      .filter((form) => signatories.some((person) => person.form_id === form.id && person.employee_id === actor.id))
      .map((form) => ({ group_key: form.group_key, form: describe(form) }))
  }

  const seats = await loadSeats(cycleId)
  const conflicts = await listAwardConflicts([cycleId])
  const owners = await listSignatureOwners(seats.map((seat) => seat.employee_id))
  return [...new Set(screening.nominations.map((nomination) => nomination.group_key))].map((key) => {
    const rows = groupRows(screening, key)
    const form = forms.find((item) => item.group_key === key)
    return {
      group_key: key,
      is_ready: isReady(rows),
      candidates: candidatesFor(cycleId, rows, seats, conflicts).map((seat) => ({
        employee_id: seat.employee_id,
        name: seat.name,
        role: seat.role,
        suggested: seat.suggested,
        has_signature: owners.has(seat.employee_id),
      })),
      form: form ? { ...describe(form), is_outdated: isOutdated(form.snapshot, rows) } : null,
    }
  })
}

// What still keeps each award from being endorsed: every one of its rating forms (one per grant
// level) must be sent, up to date and signed by all its signatories (client request, 2026-12-21).
// Returns a Map of category ID to a list of { award_name, reason, waiting_for }.
async function listUnsignedForms(cycleId) {
  // No actor: only the ratings are used, not what a particular person may do.
  const screening = await listScreening(cycleId, { id: null }, true)
  const [forms] = await db.query('SELECT * FROM praise_rating_forms WHERE cycle_id = ? AND recalled_at IS NULL', [cycleId])
  const signatories = await loadSignatories(forms.map((form) => form.id))
  const unsigned = new Map()
  for (const key of new Set(screening.nominations.map((nomination) => nomination.group_key))) {
    const rows = groupRows(screening, key)
    const form = forms.find((item) => item.group_key === key)
    const waitingFor = signatories.filter((person) => person.form_id === form?.id && !person.signed_at).map((person) => person.signatory_name)
    let reason = null
    if (!form) reason = 'not_sent'
    else if (isOutdated(form.snapshot, rows)) reason = 'outdated'
    else if (waitingFor.length > 0) reason = 'waiting'
    if (!reason) continue
    const categoryId = rows[0].category_id
    unsigned.set(categoryId, [...(unsigned.get(categoryId) ?? []), { award_name: rows[0].award_name, reason, waiting_for: waitingFor }])
  }
  return unsigned
}

// An award whose rating is finished: its form's numbers and who may sign it.
async function loadReadyAward(cycleId, key, actor) {
  const screening = await listScreening(cycleId, actor, true)
  const rows = groupRows(screening, key)
  if (rows.length === 0) throw new HttpError(404, 'There are no nominees to put on this form. Reload the page.')
  if (!isReady(rows)) throw new HttpError(409, 'The committee has not finished rating every nominee for this award yet.')
  return {
    categoryId: rows[0].category_id,
    snapshot: await buildSnapshot(screening, rows),
    candidates: candidatesFor(cycleId, rows, await loadSeats(cycleId), await listAwardConflicts([cycleId])),
  }
}

// ---------------------------------------------------------------------------------------------
// Sending, signing, recalling
// ---------------------------------------------------------------------------------------------

async function inTransaction(work) {
  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    const result = await work(connection)
    await connection.commit()
    return result
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

async function sendForm(body, actor) {
  const cycleId = Number(body?.cycle_id)
  const key = String(body?.group_key ?? '')
  const chosen = Array.isArray(body?.signatories) ? [...new Set(body.signatories.map(String))] : []
  if (chosen.length === 0) throw new HttpError(400, 'Choose at least one signatory.')

  const { categoryId, snapshot, candidates } = await loadReadyAward(cycleId, key, actor)
  // Kept in the committee's order, whatever order they were picked in.
  const signatories = candidates.filter((candidate) => chosen.includes(candidate.employee_id))
  if (signatories.length !== chosen.length) {
    throw new HttpError(400, 'Signatories must be active Members or the Chairperson, and not excluded from this award.')
  }

  return inTransaction(async (connection) => {
    // Locking the cycle keeps two people from sending the same award's form at once.
    await connection.query('SELECT id FROM praise_award_cycles WHERE id = ? FOR UPDATE', [cycleId])
    const [active] = await connection.query(
      'SELECT id FROM praise_rating_forms WHERE cycle_id = ? AND group_key = ? AND recalled_at IS NULL',
      [cycleId, key],
    )
    if (active.length > 0) throw new HttpError(409, 'This form was already sent for signature. Reload the page.')
    const [result] = await connection.query('INSERT INTO praise_rating_forms SET ?', [
      { cycle_id: cycleId, category_id: categoryId, group_key: key, snapshot: JSON.stringify(snapshot), sent_by: actor.id },
    ])
    await connection.query(
      'INSERT INTO praise_rating_form_signatories (form_id, employee_id, role, signatory_name, credentials, position) VALUES ?',
      [signatories.map((person, index) => [result.insertId, person.employee_id, person.role, person.name, person.credentials, index + 1])],
    )
    return { id: result.insertId, award_name: snapshot.award_name, signatories: signatories.map((person) => person.employee_id) }
  })
}

async function getActiveForm(formId, connection = db, lock = '') {
  const [[form]] = await connection.query(`SELECT * FROM praise_rating_forms WHERE id = ? ${lock}`, [Number(formId) || 0])
  if (!form) throw new HttpError(404, 'Rating form not found.')
  if (form.recalled_at) throw new HttpError(409, 'The Secretariat recalled this form. Reload the page.')
  return form
}

const signatureUse = (form, person) => ({
  signature_id: person.signature_id,
  signature_version: person.signature_version,
  image_hash: person.image_hash,
  signer_id: person.employee_id,
  document_type: 'rating_form',
  document_id: String(form.id),
  document_ref: `Rating Form No. ${form.id} - ${form.snapshot.award_name} (${form.snapshot.cycle_name})`,
})

// Only the signatory themselves can sign, with their current EMIS e-signature. The version used is
// kept, so the form does not change if they enroll a new one later. request: { ip, userAgent }.
async function signForm(formId, actor, request) {
  return inTransaction(async (connection) => {
    const form = await getActiveForm(formId, connection, 'FOR UPDATE')
    const [people] = await connection.query('SELECT * FROM praise_rating_form_signatories WHERE form_id = ?', [form.id])
    const mine = people.find((person) => person.employee_id === actor.id)
    if (!mine) throw new HttpError(403, 'You are not a signatory of this form.')
    if (mine.signed_at) throw new HttpError(409, 'You already signed this form.')
    const conflicts = await listAwardConflicts([form.cycle_id])
    if (conflicts.has(conflictKey(form.cycle_id, form.category_id, actor.id))) {
      throw new HttpError(403, 'You, or your section, are nominated for this award, so you cannot sign its form.')
    }
    const signature = await getActiveSignature(actor.id)
    if (!signature) throw new HttpError(409, 'You have no e-signature on file in EMIS. Enroll it in EMIS, then sign here.')

    const used = { signature_id: signature.id, signature_version: signature.version_number, image_hash: signature.image_hash }
    await connection.query('UPDATE praise_rating_form_signatories SET ?, signed_at = NOW() WHERE id = ?', [used, mine.id])
    await signatureAudit.recordUse(signatureUse(form, { ...mine, ...used }), { ...request, actor, action: 'signed' }, connection)
    return {
      id: form.id,
      award_name: form.snapshot.award_name,
      is_complete: people.every((person) => person.id === mine.id || person.signed_at),
    }
  })
}

// The form and its signatures stay on record, but it no longer counts and the ratings unlock. A
// fully signed form cannot be recalled while its award is endorsed: the endorsement rests on it.
async function recallForm(formId, actor) {
  return inTransaction(async (connection) => {
    const form = await getActiveForm(formId, connection, 'FOR UPDATE')
    const people = await loadSignatories([form.id])
    const [[{ endorsed }]] = await connection.query(
      'SELECT COUNT(*) AS endorsed FROM praise_nominations WHERE cycle_id = ? AND category_id = ? AND endorsed_at IS NOT NULL',
      [form.cycle_id, form.category_id],
    )
    if (Number(endorsed) > 0 && people.every((person) => person.signed_at)) {
      throw new HttpError(409, 'This award is already endorsed to the Chief of Hospital. Take back the endorsement before recalling its signed form.')
    }
    await connection.query('UPDATE praise_rating_forms SET recalled_by = ?, recalled_at = NOW() WHERE id = ?', [actor.id, form.id])
    return { id: form.id, award_name: form.snapshot.award_name, signatories: people.map((person) => person.employee_id) }
  })
}

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------

const LETTERHEAD = fs.readFileSync(path.join(__dirname, '..', 'assets', 'nomination-letterhead.pdf'))
const PAGE = { width: 936, height: 612 } // 13 x 8.5 in, landscape
const MARGIN = 40
const TABLE_TOP = PAGE.height - 128
const BOTTOM = 34
const BLACK = rgb(0, 0, 0)
const GREY = rgb(0.4, 0.4, 0.4)
const HEADER_BLUE = rgb(0.74, 0.843, 0.933)
const YELLOW = rgb(1, 1, 0) // the COH Choice form's header
const COLUMNS = [30, 200, 108, 108, 108, 108, 72, 122]
const LABELS = {
  achievements: 'Achievements & Contributions Identified',
  method: 'How the achievements and contributions were accomplished is described',
  impact: 'The impact of the achievements/ contributions',
  behavioral_indicators: 'Alignment with Behavioral Indicators',
}
const ROW_HEIGHT = 32
const SIGNATURES_PER_ROW = 3
const SIGNATURE_BLOCK = 92

// The landscape header is put together from parts of the portrait letterhead, so there is one
// letterhead file to keep up to date. box: the part (left, top, right, bottom), in points from the
// letterhead's top left; x, top, scale: where it goes on this page.
const HEADER_PARTS = [
  { box: [191, 27, 595, 74], x: 40, top: 24, scale: 0.92 }, // Republic of the Philippines ... Center
  { box: [26, 902, 285, 917], x: 40, top: 71, scale: 1 }, // phone and email
  { box: [286, 902, 409, 914], x: 40, top: 88, scale: 1 }, // address
  { box: [35, 15, 108, 90], x: 432, top: 22, scale: 1.08 }, // DOH
  { box: [109, 15, 183, 90], x: 516, top: 22, scale: 1.08 }, // MTRC
  { box: [411, 866, 466, 928], x: 604, top: 18, scale: 1.3 }, // Bagong Pilipinas
  { box: [466.5, 880, 545, 914], x: 684, top: 34, scale: 1.3 }, // Bawat Buhay Mahalaga
  { box: [547, 866, 602, 915], x: 812.4, top: 18, scale: 1.4 }, // ISO 9001
  { box: [541, 915, 602, 926], x: 804, top: 86.6, scale: 1.4 }, // its certificate number
]

// Also draws the COH Choice form (services/cohChoiceForm.js), which has its own colour and heading
// and rows without scores. A signatory's title is their own, or else their committee role's.
async function drawPdf(snapshot, signatories, { headerColor = HEADER_BLUE, nomineeHeading = 'NOMINEES', title: formTitle = 'Rating Form' } = {}) {
  const doc = await PDFDocument.create()
  doc.setTitle(`${formTitle} - ${snapshot.award_name}`)
  doc.setProducer('PRAISE')
  const source = (await PDFDocument.load(LETTERHEAD)).getPage(0)
  const sourceHeight = source.getHeight()
  const parts = await doc.embedPages(
    HEADER_PARTS.map(() => source),
    HEADER_PARTS.map(({ box: [left, top, right, bottom] }) => ({ left, right, top: sourceHeight - top, bottom: sourceHeight - bottom })),
  )
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const safe = makeSafe(regular)
  const lefts = COLUMNS.map((_, index) => MARGIN + COLUMNS.slice(0, index).reduce((sum, width) => sum + width, 0))
  const tableWidth = COLUMNS.reduce((sum, width) => sum + width, 0)

  let page
  let y

  // A bordered cell with its text centred (or left-aligned), wrapped, and made smaller if it still
  // does not fit.
  const cell = (value, left, top, width, height, { font = regular, size = 10, align = 'center', color } = {}) => {
    page.drawRectangle({ x: left, y: top - height, width, height, borderColor: BLACK, borderWidth: 0.75, ...(color && { color }) })
    let fitted = size
    let lines = wrap(safe(value), font, fitted, width - 8)
    while (fitted > 6 && lines.length * fitted * 1.2 > height - 4) {
      fitted -= 0.5
      lines = wrap(safe(value), font, fitted, width - 8)
    }
    let baseline = top - (height - lines.length * fitted * 1.2) / 2 - fitted * 0.95
    for (const line of lines) {
      const x = align === 'left' ? left + 5 : left + (width - font.widthOfTextAtSize(line, fitted)) / 2
      page.drawText(line, { x, y: baseline, font, size: fitted, color: BLACK })
      baseline -= fitted * 1.2
    }
  }

  const newPage = () => {
    page = doc.addPage([PAGE.width, PAGE.height])
    HEADER_PARTS.forEach(({ box: [left, top, right, bottom], x, top: pageTop, scale }, index) => {
      const width = (right - left) * scale
      const height = (bottom - top) * scale
      page.drawPage(parts[index], { x, y: PAGE.height - pageTop - height, width, height })
    })
    y = TABLE_TOP
  }

  const awardBar = () => {
    const awardWidth = COLUMNS[0] + COLUMNS[1]
    const title = { font: bold, size: 10.5, color: headerColor }
    cell('AWARD', MARGIN, y, awardWidth, 26, title)
    cell(snapshot.award_name.toUpperCase(), MARGIN + awardWidth, y, tableWidth - awardWidth, 26, title)
    y -= 26
  }

  const tableHeader = () => {
    awardBar()
    const headings = ['NO.', nomineeHeading, ...CRITERIA_KEYS.map((key) => LABELS[key]), 'TOTAL SCORE', 'REMARKS']
    headings.forEach((heading, index) => {
      const criterion = CRITERIA_KEYS[index - 2]
      cell(heading, lefts[index], y, COLUMNS[index], criterion ? 60 : 76, { font: bold, size: 9.5 })
      if (criterion) cell(`${snapshot.weights[criterion]}%`, lefts[index], y - 60, COLUMNS[index], 16, { font: bold })
    })
    y -= 76
  }

  newPage()
  tableHeader()
  snapshot.rows.forEach((row, rowIndex) => {
    if (y - ROW_HEIGHT < BOTTOM) {
      newPage()
      tableHeader()
    }
    const values = [
      String(rowIndex + 1),
      row.nominee_name.toUpperCase(),
      ...CRITERIA_KEYS.map((key) => row.criteria?.[key].toFixed(2) ?? ''),
      row.total?.toFixed(2) ?? '',
      '', // Remarks stay blank: Members give ratings only.
    ]
    values.forEach((value, index) => {
      cell(value, lefts[index], y, COLUMNS[index], ROW_HEIGHT, {
        font: index === 6 ? bold : regular,
        align: index === 1 ? 'left' : 'center',
      })
    })
    y -= ROW_HEIGHT
  })

  // Signatures: the e-signature over the printed name, three to a row. A row that is not full is
  // centred. They stay together: if they do not all fit, they go on a new page under the award name.
  y -= 8
  if (y - Math.ceil(signatories.length / SIGNATURES_PER_ROW) * SIGNATURE_BLOCK < BOTTOM - 14) {
    newPage()
    awardBar()
    y -= 8
  }
  for (let start = 0; start < signatories.length; start += SIGNATURES_PER_ROW) {
    const people = signatories.slice(start, start + SIGNATURES_PER_ROW)
    const width = tableWidth / SIGNATURES_PER_ROW
    const left = MARGIN + (tableWidth - width * people.length) / 2
    const nameLine = y - 56
    for (const [index, person] of people.entries()) {
      const centre = left + width * index + width / 2
      const centred = (value, font, size, baseline, color = BLACK) => {
        const shown = safe(value)
        let fitted = size
        while (fitted > 6 && font.widthOfTextAtSize(shown, fitted) > width - 16) fitted -= 0.5
        page.drawText(shown, { x: centre - font.widthOfTextAtSize(shown, fitted) / 2, y: baseline, font, size: fitted, color })
      }
      if (person.signature) {
        const image = /png/i.test(person.signature.mime_type ?? '')
          ? await doc.embedPng(person.signature.image)
          : await doc.embedJpg(person.signature.image)
        const scale = Math.min(150 / image.width, 44 / image.height, 1)
        page.drawImage(image, {
          x: centre - (image.width * scale) / 2,
          y: nameLine + 7,
          width: image.width * scale,
          height: image.height * scale,
        })
      }
      centred([person.name.toUpperCase(), person.credentials].filter(Boolean).join(', '), bold, 10.5, nameLine)
      centred(person.title ?? ROLE_TITLES[person.role] ?? 'PRAISE Member', regular, 10, nameLine - 13)
      if (person.signed_at) {
        const signedAt = new Date(person.signed_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
        centred(`E-signed ${signedAt}`, regular, 7, nameLine - 23, GREY)
      }
    }
    y -= SIGNATURE_BLOCK
  }

  return { bytes: await doc.save(), fileName: `${formTitle} - ${snapshot.award_name.replaceAll('/', '-')}.pdf` }
}

// Before sending: the current averages, with blank signature lines for the suggested signatories.
async function buildPreview(cycleId, key, actor) {
  const { snapshot, candidates } = await loadReadyAward(cycleId, key, actor)
  return { ...(await drawPdf(snapshot, candidates.filter((candidate) => candidate.suggested))), signatureUses: [] }
}

// The exact signature version a form was signed with. used: the row that recorded the signing.
async function loadUsedSignature(used, signerId, signerName) {
  const signature = await getSignatureVersion(used.signature_id, signerId)
  if (signature?.image_hash !== used.image_hash) {
    throw new HttpError(409, `The e-signature ${signerName} signed with is no longer in EMIS, so this form cannot be shown.`)
  }
  return signature
}

// A sent form, for the Secretariat and its signatories only: it shows the scores.
async function buildSentForm(formId, actor, canSeeResults) {
  const form = await getActiveForm(formId)
  const people = await loadSignatories([form.id])
  if (!canSeeResults && !people.some((person) => person.employee_id === actor.id)) {
    throw new HttpError(403, "You don't have access to this.")
  }
  const signatories = []
  for (const person of people) {
    const signature = person.signed_at ? await loadUsedSignature(person, person.employee_id, person.signatory_name) : null
    signatories.push({ ...person, name: person.signatory_name, signature })
  }
  return {
    ...(await drawPdf(form.snapshot, signatories)),
    signatureUses: people.filter((person) => person.signed_at).map((person) => signatureUse(form, person)),
  }
}

module.exports = { YELLOW, buildPreview, buildSentForm, drawPdf, listRatingForms, listUnsignedForms, loadUsedSignature, recallForm, sendForm, signForm }
