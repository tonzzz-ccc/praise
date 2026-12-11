// Dashboard: the current cycle's stage, nominee counts per award, and last cycle's awardees for
// everyone; nomination statuses for the Secretariat only
// (validation access), because nominators must not be able to tell who is already nominated.
const { db } = require('../config/db')
const { hasPermission } = require('./access')
const { todayString } = require('./eligibility')
const { loadLookups } = require('./nominations')
const { listAwardees } = require('./records')

// Statuses that count as a live nominee. Drafts are private; closed counts like disqualified.
const NOT_COUNTED = ['draft', 'disqualified', 'closed']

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

// Awardees of the most recent earlier cycle that has any, for the Hall of Fame.
async function getHallOfFame(currentCycle, lookups) {
  const [cycles] = await db.query(
    "SELECT * FROM praise_award_cycles WHERE id <> ? AND status <> 'draft' ORDER BY period_start DESC",
    [currentCycle?.id ?? 0],
  )
  // The current cycle counts too once its winners are chosen.
  const candidates = currentCycle ? [currentCycle, ...cycles] : cycles
  for (const cycle of candidates) {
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
    result.secretariat = { statuses: await countStatuses(cycle.id) }
  }
  return result
}

module.exports = { getDashboard }
