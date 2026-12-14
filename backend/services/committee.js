const { db } = require('../config/db')
const { getEmployee, getEmployeeNames } = require('./emis')
const { HttpError, conflictKey, listAwardConflicts, listCategories } = require('./nominations')

// Fixed seats per cycle. Nobody is relieved or replaced for a conflict of interest: a member who
// is nominated, or whose section is nominated, keeps their seat and role and is only excluded from
// that award (listAwardConflicts in services/nominations.js; client request, 2026-12-14).
// 'relieved' remains only on records made before that change.
const SEATS = { chair: 1, secretariat: 3, member: 5 }
const ROLES = Object.keys(SEATS)
const ROLE_NAMES = { chair: 'Chairperson', secretariat: 'Secretariat member', member: 'Member' }

async function getMember(id) {
  const [[member]] = await db.query('SELECT * FROM praise_committee_members WHERE id = ?', [id])
  if (!member) throw new HttpError(404, 'Committee member not found.')
  return member
}

// Whoever manages the committee also sees the awards each member is excluded from. Others do not,
// since it would tell them who is nominated.
async function listMembers(cycleId, canManage = false) {
  const [rows] = await db.query(
    "SELECT * FROM praise_committee_members WHERE cycle_id = ? ORDER BY FIELD(role, 'chair', 'secretariat', 'member'), id",
    [cycleId],
  )
  const names = await getEmployeeNames()
  const nameOf = (employeeId) => names.get(employeeId) ?? employeeId
  const conflicts = canManage && rows.length > 0 ? await listAwardConflicts([Number(cycleId)]) : new Set()
  const categories = conflicts.size > 0 ? await listCategories() : []
  const excludedFrom = (row) =>
    categories
      .filter((category) => conflicts.has(conflictKey(row.cycle_id, category.id, row.employee_id)))
      .map((category) => category.name)

  return rows.map((row) => ({ ...row, name: nameOf(row.employee_id), ...(canManage && { excluded_from: excludedFrom(row) }) }))
}

async function assertSeatOpen(cycleId, role) {
  const [[{ total }]] = await db.query(
    'SELECT COUNT(*) AS total FROM praise_committee_members WHERE cycle_id = ? AND role = ?',
    [cycleId, role],
  )
  if (Number(total) >= SEATS[role]) {
    const seats = SEATS[role]
    throw new HttpError(409, `The committee has ${seats} ${ROLE_NAMES[role]}${seats > 1 ? 's' : ''} only, and that is already filled.`)
  }
}

async function addMember(body) {
  const cycleId = Number(body.cycle_id)
  const [[cycle]] = await db.query('SELECT id FROM praise_award_cycles WHERE id = ?', [cycleId])
  if (!cycle) throw new HttpError(400, 'Select an award cycle.')
  if (!ROLES.includes(body.role)) throw new HttpError(400, 'Select a committee role.')

  const employee = body.employee_id ? await getEmployee(body.employee_id) : null
  if (!employee?.is_active) throw new HttpError(400, 'Select an active employee.')
  await assertSeatOpen(cycleId, body.role)

  try {
    const [result] = await db.query('INSERT INTO praise_committee_members SET ?', {
      cycle_id: cycleId,
      employee_id: employee.id,
      role: body.role,
    })
    return getMember(result.insertId)
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'This employee is already on the committee.')
    }
    throw error
  }
}

// Returns a member relieved before relief was removed (2026-12-14) to the committee. Screening
// already done by the rest of the committee is kept; the member takes part from here on.
async function reinstateMember(id) {
  const member = await getMember(id)
  if (member.status !== 'relieved') throw new HttpError(409, 'This member is not relieved.')

  await db.query(
    "UPDATE praise_committee_members SET status = 'active', relieved_reason = NULL, relieved_at = NULL WHERE id = ? AND status = 'relieved'",
    [id],
  )
  return getMember(id)
}

// For correcting a mistaken entry. A relieved member stays, as the record of the relief.
async function removeMember(id) {
  const member = await getMember(id)
  if (member.status === 'relieved') throw new HttpError(409, 'A relieved member stays on record and cannot be removed.')

  try {
    await db.query('DELETE FROM praise_committee_members WHERE id = ?', [id])
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      throw new HttpError(409, 'This member has already scored nominees, so they stay on record.')
    }
    throw error
  }
}

module.exports = { SEATS, addMember, listMembers, reinstateMember, removeMember }
