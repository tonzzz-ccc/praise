// E-signature audit trail: every time PRAISE puts an employee's EMIS e-signature on a document.
// PRAISE must not write EMIS's signature_usage_log, so it keeps its own (praise_signature_audit).
// Rows are only added, never changed or deleted.
const { db } = require('../config/db')
const { getEmployeeNames } = require('./emis')
const { HttpError } = require('./nominations')

const DOCUMENT_TYPES = { nomination_form: 'Nomination form', rating_form: 'Committee rating form', coh_choice_form: 'COH Choice form' }
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_PAGE_SIZE = 100

// use: what buildNominationForm reports as signatureUse. Called before the document is sent, so a
// signed document never leaves without its audit row. connection: pass one to record it in the
// same transaction as the signing.
async function recordUse(use, { actor, action, ip, userAgent }, connection = db) {
  if (!use) return
  await connection.query('INSERT INTO praise_signature_audit SET ?', [
    {
      ...use,
      document_ref: use.document_ref?.slice(0, 255) ?? null,
      performed_by: actor.id,
      action,
      ip_address: ip ? String(ip).slice(0, 45) : null,
      user_agent: userAgent ? String(userAgent).slice(0, 255) : null,
    },
  ])
}

// Newest first, with optional filters: q (signer, opened by or document), from/to (YYYY-MM-DD),
// document_type and action.
async function listUses(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1)
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(query.page_size, 10) || 25))
  const names = await getEmployeeNames()

  const where = []
  const values = []
  for (const [key, operator] of [['from', '>='], ['to', '<']]) {
    if (!query[key]) continue
    if (!ISO_DATE.test(String(query[key]))) throw new HttpError(400, 'Enter valid dates.')
    where.push(`used_at ${operator} ${key === 'to' ? 'DATE_ADD(?, INTERVAL 1 DAY)' : '?'}`)
    values.push(String(query[key]))
  }
  if (query.document_type && DOCUMENT_TYPES[query.document_type]) {
    where.push('document_type = ?')
    values.push(query.document_type)
  }
  if (['viewed', 'downloaded', 'signed'].includes(query.action)) {
    where.push('action = ?')
    values.push(query.action)
  }
  const search = String(query.q ?? '').trim().toLowerCase()
  if (search) {
    // Names live in EMIS, so match them here and search by ID in the table.
    const ids = [...names].filter(([, name]) => name.toLowerCase().includes(search)).map(([id]) => id)
    const like = `%${search}%`
    where.push(`(LOWER(document_ref) LIKE ? OR signer_id LIKE ? OR performed_by LIKE ?${ids.length ? ' OR signer_id IN (?) OR performed_by IN (?)' : ''})`)
    values.push(like, like, like, ...(ids.length ? [ids, ids] : []))
  }
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : ''

  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM praise_signature_audit ${filter}`, values)
  const [rows] = await db.query(
    `SELECT * FROM praise_signature_audit ${filter} ORDER BY used_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...values, pageSize, (page - 1) * pageSize],
  )
  return {
    total: Number(total),
    page,
    page_size: pageSize,
    document_types: DOCUMENT_TYPES,
    rows: rows.map((row) => ({
      ...row,
      signer_name: names.get(row.signer_id) ?? row.signer_id,
      performed_by_name: names.get(row.performed_by) ?? row.performed_by,
      document_label: DOCUMENT_TYPES[row.document_type] ?? row.document_type,
    })),
  }
}

module.exports = { listUses, recordUse }
