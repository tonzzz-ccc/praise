// Dashboard: the current cycle's stage, nominee counts per award, and last cycle's awardees for
// everyone; nomination statuses, nominees by division and recent activity for the Secretariat only
// (validation access), because nominators must not be able to tell who is already nominated.
const { db } = require('../config/db')
const { hasPermission } = require('./access')
const { listDivisions } = require('./emis')
const { todayString } = require('./eligibility')
const { loadLookups } = require('./nominations')
const { listAwardees } = require('./records')

// Statuses that count as a live nominee. Drafts are private; closed counts like disqualified.
const NOT_COUNTED = ['draft', 'disqualified', 'closed']
const ACTIVITY_LIMIT = 6

const dayOf = (value) => (value ? String(value).slice(0, 10) : null)

// The cycle the dashboard is about: the open or screening one, else the most recent that started.
async function getCurrentCycle() {
  const [[cycle]] = await db.query(
    `SELECT * FROM praise_award_cycles
     ORDER BY status IN ('open', 'screening') DESC, status = 'draft', period_start DESC LIMIT 1`,
  )
  return cycle ?? null
}

// Where the cycle is: 0 Nominations, 1 Validation and screening, 2 COH approval,
// 3 Awarding ceremony, 4 finished. Worked out from what has happened, not from a schedule.
async function getStage(cycle) {
  if (cycle.status === 'closed') return 4
  const today = todayString()
  if (cycle.status !== 'screening' && today <= dayOf(cycle.nomination_end)) return 0

  const [[row]] = await db.query(
    `SELECT SUM(endorsed_at IS NOT NULL) AS endorsed, SUM(status = 'awarded') AS awarded
     FROM praise_nominations WHERE cycle_id = ?`,
    [cycle.id],
  )
  const [[choices]] = await db.query('SELECT COUNT(*) AS total FROM praise_coh_choices WHERE cycle_id = ?', [cycle.id])
  if (Number(row.awarded) > 0 || Number(choices.total) > 0) {
    return cycle.ceremony_date && dayOf(cycle.ceremony_date) < today ? 4 : 3
  }
  return Number(row.endorsed) > 0 ? 2 : 1
}

async function countPerAward(cycleId) {
  const [rows] = await db.query(
    `SELECT c.id, c.name, COUNT(n.id) AS total FROM praise_award_categories c
     LEFT JOIN praise_nominations n ON n.category_id = c.id AND n.cycle_id = ? AND n.status NOT IN (?)
     WHERE c.is_active = 1 GROUP BY c.id, c.name, c.sort_order ORDER BY c.sort_order, c.id`,
    [cycleId, NOT_COUNTED],
  )
  return rows.map((row) => ({ id: row.id, name: row.name, total: Number(row.total) }))
}

// Nominee total of the cycle that started before this one, for the "vs last cycle" note.
async function getPreviousCycleTotal(cycle) {
  const [[previous]] = await db.query(
    'SELECT id, name FROM praise_award_cycles WHERE period_start < ? ORDER BY period_start DESC LIMIT 1',
    [cycle.period_start],
  )
  if (!previous) return null
  const [[row]] = await db.query('SELECT COUNT(*) AS total FROM praise_nominations WHERE cycle_id = ? AND status NOT IN (?)', [
    previous.id,
    NOT_COUNTED,
  ])
  return { name: previous.name, total: Number(row.total) }
}

async function countStatuses(cycleId) {
  const [rows] = await db.query(
    "SELECT status, COUNT(*) AS total FROM praise_nominations WHERE cycle_id = ? AND status <> 'draft' GROUP BY status",
    [cycleId],
  )
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.total)]))
}

// Live nominees per EMIS division: an individual's own division, or a section's division.
async function countByDivision(cycleId) {
  const [divisions, [rows]] = await Promise.all([
    listDivisions(),
    db.query(
      `SELECT COALESCE(du.id, ds.id) AS division_id, COUNT(*) AS total
       FROM praise_nominations n
       LEFT JOIN users u ON u.user_id = n.employee_id
       LEFT JOIN reference_divisions du ON du.id = u.division_id
       LEFT JOIN reference_sections s ON s.id = n.section_id
       LEFT JOIN reference_divisions ds ON ds.id = s.division_id
       WHERE n.cycle_id = ? AND n.status NOT IN (?)
       GROUP BY COALESCE(du.id, ds.id)`,
      [cycleId, NOT_COUNTED],
    ),
  ])
  const counts = new Map(rows.map((row) => [row.division_id, Number(row.total)]))
  const list = divisions.map((division) => ({ name: division.name, total: counts.get(division.id) ?? 0 }))
  const unassigned = counts.get(null) ?? 0
  if (unassigned > 0) list.push({ name: 'No division on record', total: unassigned })
  return list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

// The latest things that happened in the cycle. Nominee names are left out on purpose.
async function listActivity(cycleId, lookups) {
  const awardName = (id) => lookups.categories.get(id)?.name ?? 'an award'
  const [rows] = await db.query(
    `SELECT category_id, status, submitted_at, validated_at, endorsed_at, coh_decided_at, updated_at
     FROM praise_nominations WHERE cycle_id = ? AND status <> 'draft'`,
    [cycleId],
  )
  const events = []
  for (const row of rows) {
    const award = awardName(row.category_id)
    if (row.submitted_at) events.push({ type: 'submitted', at: row.submitted_at, text: `New nomination under ${award}` })
    if (row.validated_at) events.push({ type: 'validated', at: row.validated_at, text: `Nomination under ${award} passed validation` })
    if (row.endorsed_at) events.push({ type: 'endorsed', at: row.endorsed_at, text: `Nominee for ${award} was endorsed to the COH` })
    if (row.status === 'awarded' && row.coh_decided_at) events.push({ type: 'awarded', at: row.coh_decided_at, text: `The COH chose the winner of ${award}` })
    if (row.status === 'disqualified') events.push({ type: 'disqualified', at: row.updated_at, text: `A nomination under ${award} was disqualified` })
  }

  const [scores] = await db.query(
    `SELECT m.employee_id, COUNT(*) AS total, MAX(sc.updated_at) AS at
     FROM praise_screening_scores sc
     JOIN praise_committee_members m ON m.id = sc.committee_member_id
     WHERE m.cycle_id = ? GROUP BY m.employee_id`,
    [cycleId],
  )
  for (const row of scores) {
    const name = lookups.names.get(row.employee_id) ?? 'A committee member'
    const total = Number(row.total)
    events.push({ type: 'screened', at: row.at, text: `${name} rated ${total} ${total === 1 ? 'nominee' : 'nominees'}` })
  }

  return events
    .filter((event) => event.at)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, ACTIVITY_LIMIT)
}

// Awardees of the most recent cycle whose winners the Secretariat has shown on the Dashboard, for
// the Hall of Fame. Winners are not shown on their own when the COH picks them.
async function getHallOfFame(currentCycle, lookups) {
  const [cycles] = await db.query(
    "SELECT * FROM praise_award_cycles WHERE id <> ? AND status <> 'draft' ORDER BY period_start DESC",
    [currentCycle?.id ?? 0],
  )
  // The current cycle counts too once its winners are shown.
  const candidates = currentCycle ? [currentCycle, ...cycles] : cycles
  for (const cycle of candidates) {
    if (!cycle.winners_shown_at) continue
    const awardees = await listAwardees(cycle, lookups)
    if (awardees.length > 0) {
      return {
        cycle: { id: cycle.id, name: cycle.name },
        awardees: awardees.map((awardee) => ({
          key: awardee.key,
          name: awardee.awardee_name,
          unit: awardee.nominee_type === 'section' ? 'Section award' : awardee.unit_name,
          award_name: awardee.award_name,
          nominee_type: awardee.nominee_type,
        })),
      }
    }
  }
  return null
}

async function getDashboard(actor) {
  const cycle = await getCurrentCycle()
  const lookups = await loadLookups()
  const hallOfFame = await getHallOfFame(cycle, lookups)
  if (!cycle) return { cycle: null, hall_of_fame: hallOfFame }

  const [stage, categories, previous] = await Promise.all([getStage(cycle), countPerAward(cycle.id), getPreviousCycleTotal(cycle)])
  const result = {
    cycle: {
      id: cycle.id,
      name: cycle.name,
      status: cycle.status,
      nomination_start: dayOf(cycle.nomination_start),
      nomination_end: dayOf(cycle.nomination_end),
      ceremony_date: dayOf(cycle.ceremony_date),
    },
    stage,
    categories,
    previous,
    hall_of_fame: hallOfFame,
  }

  if (hasPermission(actor, 'validation')) {
    const [statuses, divisions, activity] = await Promise.all([countStatuses(cycle.id), countByDivision(cycle.id), listActivity(cycle.id, lookups)])
    result.secretariat = { statuses, divisions, activity }
  }
  return result
}

module.exports = { getDashboard }
