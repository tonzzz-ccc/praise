const { db } = require('../config/db')
const {
  CRITERIA_KEYS,
  HttpError,
  SCREENED_STATUSES,
  addNames,
  conflictKey,
  getNominationRow,
  hasAwardConflict,
  isOwnNomination,
  listAwardConflicts,
  loadLookups,
} = require('./nominations')


// Rating matrix: each criterion is rated 0 (No evidence) to 4 (Exceptional evidence) and earns
// that share of its weight, e.g. 3 on a 30% criterion = 22.5%. The total is out of 100%.
const RATING_MAX = 4

function weightedTotal(scores, weights) {
  const total = CRITERIA_KEYS.reduce((sum, key) => sum + (Number(scores[key]) / RATING_MAX) * weights[key], 0)
  return Math.round(total * 100) / 100
}

const average = (values) =>
  values.length === 0 ? null : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100

// One award (and grant level, for awards like Dangal that rank each level separately).
const groupKey = (nomination) => `${nomination.category_id}:${nomination.tier_id ?? ''}`

async function getMyMembership(cycleId, actor) {
  const [[member]] = await db.query('SELECT * FROM praise_committee_members WHERE cycle_id = ? AND employee_id = ?', [
    cycleId,
    actor.id,
  ])
  return member ?? null
}

// Only the Members rate; the Chairperson and the Secretariat seats view the screening (client
// request, 2026-12-14). Scores from a Chairperson or Secretariat seat, or from a member excluded
// from that award (they or their section are nominated in it), do not count, even if given earlier.
const RATING_ROLES = ['member']

async function loadScores(nominationIds) {
  if (nominationIds.length === 0) return []
  const [rows] = await db.query(
    `SELECT s.*, c.employee_id, c.role, n.cycle_id, n.category_id FROM praise_screening_scores s
     JOIN praise_committee_members c ON c.id = s.committee_member_id
     JOIN praise_nominations n ON n.id = s.nomination_id
     WHERE s.nomination_id IN (?) AND c.role IN (?) ORDER BY c.id`,
    [nominationIds, RATING_ROLES],
  )
  const conflicts = await listAwardConflicts([...new Set(rows.map((row) => row.cycle_id))])
  return rows.filter((row) => !conflicts.has(conflictKey(row.cycle_id, row.category_id, row.employee_id)))
}

// Nominations on a rating form that is out for signature (services/ratingForm.js). Their ratings
// are locked until the Secretariat recalls the form.
async function listLockedNominations(cycleId) {
  const [forms] = await db.query('SELECT snapshot FROM praise_rating_forms WHERE cycle_id = ? AND recalled_at IS NULL', [cycleId])
  return new Set(forms.flatMap((form) => form.snapshot.rows.map((row) => row.nomination_id)))
}

// Every member sees their own scores. Only someone allowed to see results (the Secretariat)
// sees everyone's scores, the averages and the ranking.
async function listScreening(cycleId, actor, canSeeResults) {
  const [[cycle]] = await db.query('SELECT id, name, status FROM praise_award_cycles WHERE id = ?', [cycleId])
  if (!cycle) throw new HttpError(404, 'Award cycle not found.')

  const membership = await getMyMembership(cycle.id, actor)
  const [rows] = await db.query('SELECT * FROM praise_nominations WHERE cycle_id = ? AND status IN (?) ORDER BY category_id, tier_id, id', [
    cycle.id,
    SCREENED_STATUSES,
  ])
  const [memberRows] = await db.query(
    "SELECT nomination_id, employee_id FROM praise_nomination_members WHERE nomination_id IN (?)",
    [rows.length ? rows.map((row) => row.id) : [0]],
  )
  const [activeMembers] = await db.query(
    "SELECT employee_id FROM praise_committee_members WHERE cycle_id = ? AND status = 'active' AND role IN (?)",
    [cycle.id, RATING_ROLES],
  )
  const conflicts = await listAwardConflicts([cycle.id])
  const isExcluded = (row, employeeId) => conflicts.has(conflictKey(cycle.id, row.category_id, employeeId))
  const [documentRows] = await db.query(
    'SELECT id, nomination_id, criterion, doc_type, file_name, mime_type, file_size FROM praise_nomination_documents WHERE nomination_id IN (?) ORDER BY id',
    [rows.length ? rows.map((row) => row.id) : [0]],
  )
  const locked = await listLockedNominations(cycle.id)
  const lookups = await loadLookups()
  const scores = await loadScores(rows.map((row) => row.id))
  const nameOf = (employeeId) => lookups.names.get(employeeId) ?? employeeId

  const nominations = rows.map((row) => {
    const category = lookups.categories.get(row.category_id)
    const weights = category.criteria_weights
    const isOwn =
      row.employee_id === actor.id ||
      row.nominator_employee_id === actor.id ||
      memberRows.some((member) => member.nomination_id === row.id && member.employee_id === actor.id)
    // Excluded from this whole award: the member or their section is nominated in it.
    const excluded = isExcluded(row, actor.id)
    const mine = membership && scores.find((score) => score.nomination_id === row.id && score.committee_member_id === membership.id)
    const all = scores.filter((score) => score.nomination_id === row.id)
    // Active members who can score this nominee (not excluded from the award, not its nominator).
    const scorers = activeMembers.filter(
      (member) => !isExcluded(row, member.employee_id) && member.employee_id !== row.nominator_employee_id,
    )
    const { form_responses: responses, eligibility_snapshot: _snapshot, ...rest } = addNames(row, lookups)

    return {
      ...rest,
      group_key: groupKey(row),
      weights,
      justifications: Object.fromEntries(CRITERIA_KEYS.map((key) => [key, responses?.[key]?.justification ?? ''])),
      my_scores: mine?.scores ?? null,
      my_total: mine ? weightedTotal(mine.scores, weights) : null,
      can_score: Boolean(
        membership?.status === 'active' && RATING_ROLES.includes(membership.role) && row.status === 'validated' && !isOwn && !excluded && !locked.has(row.id),
      ),
      is_own_nomination: isOwn,
      is_excluded: excluded,
      // Supporting documents, for active members not excluded from the award and for the Secretariat.
      documents:
        canSeeResults || (membership?.status === 'active' && !excluded)
          ? documentRows.filter((document) => document.nomination_id === row.id)
          : [],
      ...(canSeeResults && {
        scores: all.map((score) => ({
          committee_member_id: score.committee_member_id,
          name: nameOf(score.employee_id),
          role: score.role,
          scores: score.scores,
          total: weightedTotal(score.scores, weights),
        })),
        average: average(all.map((score) => weightedTotal(score.scores, weights))),
        scorers: scorers.length,
        // Rated by everyone who can, or already finalized: ready for the rating form.
        is_fully_rated:
          all.length > 0 &&
          (row.status !== 'validated' || scorers.every((member) => all.some((score) => score.employee_id === member.employee_id))),
      }),
    }
  })

  if (canSeeResults) {
    for (const nomination of nominations) {
      const higher = nominations.filter(
        (other) => other.group_key === nomination.group_key && other.average !== null && other.average > (nomination.average ?? -1),
      )
      nomination.rank = nomination.average === null ? null : higher.length + 1
    }
  }

  return {
    cycle,
    membership: membership && { id: membership.id, role: membership.role, status: membership.status },
    active_members: activeMembers.length,
    criteria: CRITERIA_KEYS,
    rating_max: RATING_MAX,
    nominations,
  }
}

function cleanScores(body) {
  const scores = Object.fromEntries(CRITERIA_KEYS.map((key) => [key, Number(body?.scores?.[key])]))
  if (Object.values(scores).some((score) => !Number.isInteger(score) || score < 0 || score > RATING_MAX)) {
    throw new HttpError(400, `Rate each criterion from 0 to ${RATING_MAX}.`)
  }
  return scores
}

// A member can change their scores until the Secretariat finalizes the award or sends its rating
// form for signature.
async function saveScore(nominationId, body, actor) {
  const scores = cleanScores(body)
  const nomination = await getNominationRow(nominationId)
  if (nomination.status !== 'validated') throw new HttpError(409, 'Screening for this nomination is already finished.')

  const membership = await getMyMembership(nomination.cycle_id, actor)
  if (!membership) throw new HttpError(403, 'Only members of this cycle\'s committee can score nominees.')
  if (membership.status !== 'active') throw new HttpError(403, 'You have been relieved from this cycle\'s committee.')
  if (!RATING_ROLES.includes(membership.role)) {
    throw new HttpError(403, 'The Chairperson and the Secretariat view the screening. Only the Members rate nominees.')
  }
  if (await isOwnNomination(nomination, actor)) throw new HttpError(403, 'You cannot score a nomination you are part of.')
  if (await hasAwardConflict(nomination, actor.id)) {
    throw new HttpError(403, 'You, or your section, are nominated for this award, so you take no part in screening it.')
  }

  if ((await listLockedNominations(nomination.cycle_id)).has(nomination.id)) {
    throw new HttpError(409, 'The rating form for this award is out for signature, so its ratings are locked.')
  }

  await db.query(
    // No remarks are taken (client request, 2026-12-15); the column stays for older ratings.
    'INSERT INTO praise_screening_scores SET ? ON DUPLICATE KEY UPDATE scores = VALUES(scores)',
    [{ nomination_id: nomination.id, committee_member_id: membership.id, scores: JSON.stringify(scores) }],
  )
  return { scores }
}

// Shortlists the top average in one award (and grant level); the rest are not selected.
// On a tie for first, the Secretariat names which of the tied nominees is shortlisted.
async function finalizeGroup(body, actor) {
  const cycleId = Number(body.cycle_id)
  const { nominations } = await listScreening(cycleId, actor, true)
  const group = nominations.filter((nomination) => nomination.group_key === body.group_key && nomination.status === 'validated')
  if (group.length === 0) throw new HttpError(409, 'There is nothing left to finalize for this award. Reload the page.')

  const unscored = group.filter((nomination) => nomination.average === null)
  if (unscored.length > 0) {
    throw new HttpError(400, `Not scored yet: ${unscored.map((nomination) => nomination.nominee_name).join(', ')}.`)
  }

  const tied = group.filter((nomination) => nomination.rank === 1)
  const winner = tied.length === 1 ? tied[0] : tied.find((nomination) => nomination.id === Number(body.winner_id))
  if (!winner) {
    throw new HttpError(409, `${tied.map((nomination) => nomination.nominee_name).join(' and ')} are tied for first. Choose who is shortlisted.`)
  }

  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    const [result] = await connection.query(
      "UPDATE praise_nominations SET status = IF(id = ?, 'shortlisted', 'not_selected') WHERE id IN (?) AND status = 'validated'",
      [winner.id, group.map((nomination) => nomination.id)],
    )
    if (result.affectedRows !== group.length) throw new HttpError(409, 'This award changed while you were finalizing. Reload the page.')
    await connection.commit()
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
  return listScreening(cycleId, actor, true)
}

module.exports = { average, finalizeGroup, listScreening, loadScores, saveScore, weightedTotal }
