// After screening: the Secretariat endorses each award's shortlisted nominees to the Chief of
// Hospital (COH), the COH picks one winner per award and makes the COH Choice picks, and the
// Secretariat records each winner's conferment date.
const { db } = require('../config/db')
const { getEmployee, getPdsRecords, listActiveEmployees, listSections } = require('./emis')
const { MIN_YEARS_OF_SERVICE, summarizeService, todayString } = require('./eligibility')
const { HttpError, addNames, isOwnNomination, loadLookups } = require('./nominations')
const cohChoiceForm = require('./cohChoiceForm')
const { listUnsignedForms } = require('./ratingForm')
const { average, loadScores, weightedTotal } = require('./screening')

// Nominations past screening: shortlisted, endorsed, picked, or endorsed and not picked.
const AWARDING_SQL = `SELECT * FROM praise_nominations
  WHERE cycle_id = ? AND (status IN ('shortlisted', 'endorsed', 'awarded') OR (status = 'not_selected' AND endorsed_at IS NOT NULL))
  ORDER BY category_id, tier_id, id`

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
// 'employee' is the permanent employee pick (its name predates the COS and committee picks).
const CHOICE_TYPES = ['section', 'employee', 'cos', 'committee']
const CHOICE_STATUSES = { employee: 'permanent', cos: 'cos' }
const STATUS_LABELS = { permanent: 'permanent', cos: 'COS' }

// A committee's members are a JSON list of employee IDs. New committee picks record no members
// (client request, 2026-12-14); the list is read only for picks made before that.
function parseMembers(value) {
  if (!value) return []
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(list) ? list.map(String) : []
  } catch {
    return []
  }
}

// Once the Secretariat records a conferment date or any release, the COH can no longer change
// the selection (client request, 2026-12-14).
function isConferred(row) {
  return Boolean(
    row.conferment_date || row.plaque_released_on || row.certificate_released_on || row.grant_released_on || (row.grant_amount ?? null) !== null,
  )
}

function choiceName(row, lookups) {
  if (row.choice_type === 'section') return lookups.sections.get(row.section_id)
  if (row.choice_type === 'committee') return row.committee_name
  return lookups.names.get(row.employee_id) ?? row.employee_id
}

async function getCycle(cycleId) {
  const [[cycle]] = await db.query('SELECT id, name, status, winners_shown_at FROM praise_award_cycles WHERE id = ?', [cycleId])
  if (!cycle) throw new HttpError(404, 'Award cycle not found.')
  return cycle
}

// Where one award stands: still in screening, ready to endorse, with the COH, or decided.
function awardStage(rows, stillScreening) {
  if (rows.some((row) => row.status === 'awarded')) return 'decided'
  if (rows.some((row) => row.status === 'endorsed')) return 'with_coh'
  return stillScreening ? 'screening' : 'ready'
}

async function listCohChoices(cycleId, lookups) {
  const [rows] = await db.query('SELECT * FROM praise_coh_choices WHERE cycle_id = ?', [cycleId])
  const nameOf = (id) => (id ? (lookups.names.get(id) ?? id) : null)
  return Object.fromEntries(
    CHOICE_TYPES.map((type) => {
      const row = rows.find((item) => item.choice_type === type)
      return [
        type,
        row
          ? {
              ...row,
              awardee_name: choiceName(row, lookups),
              can_change: !isConferred(row),
              committee_members: parseMembers(row.committee_members).map((id) => ({ id, name: nameOf(id) })),
              chosen_by_name: nameOf(row.chosen_by),
              conferment_recorded_by_name: nameOf(row.conferment_recorded_by),
            }
          : null,
      ]
    }),
  )
}

// One entry per award in the cycle that has reached the shortlist, with its nominees.
async function listAwarding(cycleId) {
  const cycle = await getCycle(cycleId)
  const [rows] = await db.query(AWARDING_SQL, [cycle.id])
  const [screening] = await db.query(
    "SELECT category_id, COUNT(*) AS total FROM praise_nominations WHERE cycle_id = ? AND status = 'validated' GROUP BY category_id",
    [cycle.id],
  )
  const lookups = await loadLookups()
  const scores = await loadScores(rows.map((row) => row.id))
  const nameOf = (id) => (id ? (lookups.names.get(id) ?? id) : null)

  const awards = new Map()
  for (const row of rows) {
    const category = lookups.categories.get(row.category_id)
    if (!awards.has(category.id)) {
      awards.set(category.id, { category_id: category.id, award_name: category.name, nominee_type: category.nominee_type, nominations: [] })
    }
    const { form_responses: _responses, eligibility_snapshot: _snapshot, ...named } = addNames(row, lookups)
    const own = scores.filter((score) => score.nomination_id === row.id)
    awards.get(category.id).nominations.push({
      ...named,
      tier_label: lookups.tiers.get(row.tier_id)?.tier_label ?? null,
      average: average(own.map((score) => weightedTotal(score.scores, category.criteria_weights))),
      scored_by: own.length,
      endorsed_by_name: nameOf(row.endorsed_by),
      coh_decided_by_name: nameOf(row.coh_decided_by),
      conferment_recorded_by_name: nameOf(row.conferment_recorded_by),
      can_change: row.status === 'awarded' && !isConferred(row),
    })
  }

  const stillScreening = new Map(screening.map((row) => [row.category_id, Number(row.total)]))
  const staged = [...awards.values()].map((award) => ({
    ...award,
    still_screening: stillScreening.get(award.category_id) ?? 0,
    stage: awardStage(award.nominations, stillScreening.has(award.category_id)),
  }))
  const unsigned = staged.some((award) => award.stage === 'ready') ? await listUnsignedForms(cycle.id) : new Map()
  return {
    cycle,
    awards: staged
      // Rating forms still to be signed before the award can be endorsed.
      .map((award) => ({ ...award, unsigned_forms: award.stage === 'ready' ? (unsigned.get(award.category_id) ?? []) : [] }))
      .sort((a, b) => lookups.categories.get(a.category_id).sort_order - lookups.categories.get(b.category_id).sort_order),
    coh_choices: await listCohChoices(cycle.id, lookups),
    coh_choice_forms: await cohChoiceForm.listForms(cycle.id),
  }
}

// The COH Choice page: the cycle and its COH Choice awardees (section, permanent employee, COS
// employee and committee), with their forms to sign.
async function getCohChoices(cycleId, actor) {
  const cycle = await getCycle(cycleId)
  return {
    cycle,
    coh_choices: await listCohChoices(cycle.id, await loadLookups()),
    coh_choice_forms: await cohChoiceForm.listForms(cycle.id),
    can_sign_forms: cohChoiceForm.isCoh(actor),
  }
}

// The COH sees only awards the Secretariat has endorsed to them.
async function listForCoh(cycleId) {
  const data = await listAwarding(cycleId)
  return {
    ...data,
    awards: data.awards
      .filter((award) => ['with_coh', 'decided'].includes(award.stage))
      .map((award) => ({ ...award, nominations: award.nominations.filter((nomination) => nomination.endorsed_at) })),
    // Awards on their way but not endorsed yet: names and stage only, so the COH knows what is
    // coming and who it is waiting on, without seeing nominees before the Secretariat endorses them.
    upcoming: data.awards
      .filter((award) => ['screening', 'ready'].includes(award.stage))
      .map((award) => ({ category_id: award.category_id, award_name: award.award_name, stage: award.stage })),
  }
}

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

function cleanIds(body) {
  const cycleId = Number(body?.cycle_id)
  const categoryId = Number(body?.category_id)
  if (!Number.isInteger(cycleId) || !Number.isInteger(categoryId)) throw new HttpError(400, 'Choose an award cycle and award.')
  return { cycleId, categoryId }
}

// Endorses every shortlisted nominee of one award (one per grant level) to the COH. Screening for
// the award must be finished, so the COH chooses from the complete shortlist, and its rating forms
// signed by every signatory (client request, 2026-12-21).
async function endorseAward(body, actor) {
  const { cycleId, categoryId } = cleanIds(body)
  const [[{ open }]] = await db.query(
    "SELECT COUNT(*) AS open FROM praise_nominations WHERE cycle_id = ? AND category_id = ? AND status = 'validated'",
    [cycleId, categoryId],
  )
  if (Number(open) > 0) throw new HttpError(409, 'Screening for this award is not finished. Finalize every level first.')

  await inTransaction(async (connection) => {
    // Locked so a form cannot be recalled between the check and the endorsement.
    await connection.query('SELECT id FROM praise_rating_forms WHERE cycle_id = ? AND category_id = ? AND recalled_at IS NULL FOR UPDATE', [
      cycleId,
      categoryId,
    ])
    if ((await listUnsignedForms(cycleId)).has(categoryId)) {
      throw new HttpError(409, 'Every signatory must sign the rating form of this award before it can be endorsed. See Committee Screening.')
    }
    const [result] = await connection.query(
      "UPDATE praise_nominations SET status = 'endorsed', endorsed_by = ?, endorsed_at = NOW() WHERE cycle_id = ? AND category_id = ? AND status = 'shortlisted'",
      [actor.id, cycleId, categoryId],
    )
    if (result.affectedRows === 0) throw new HttpError(409, 'There is no shortlisted nominee to endorse for this award. Reload the page.')
  })
  return listAwarding(cycleId)
}

// Takes an award back from the COH, only while they have not picked its winner.
async function withdrawEndorsement(body) {
  const { cycleId, categoryId } = cleanIds(body)
  await inTransaction(async (connection) => {
    const [[{ decided }]] = await connection.query(
      "SELECT COUNT(*) AS decided FROM praise_nominations WHERE cycle_id = ? AND category_id = ? AND status = 'awarded' FOR UPDATE",
      [cycleId, categoryId],
    )
    if (Number(decided) > 0) throw new HttpError(409, 'The Chief of Hospital has already picked the winner of this award.')
    const [result] = await connection.query(
      "UPDATE praise_nominations SET status = 'shortlisted', endorsed_by = NULL, endorsed_at = NULL WHERE cycle_id = ? AND category_id = ? AND status = 'endorsed'",
      [cycleId, categoryId],
    )
    if (result.affectedRows === 0) throw new HttpError(409, 'This award is not with the Chief of Hospital. Reload the page.')
  })
  return listAwarding(cycleId)
}

// The COH picks one winner per award. The award's other endorsed nominees are not selected.
async function selectWinner(nominationId, actor) {
  const [[nomination]] = await db.query('SELECT * FROM praise_nominations WHERE id = ?', [nominationId])
  if (!nomination) throw new HttpError(404, 'Nomination not found.')
  if (nomination.status !== 'endorsed') {
    const decided = nomination.status === 'awarded' || (nomination.status === 'not_selected' && nomination.coh_decided_at)
    throw new HttpError(
      409,
      decided
        ? 'This award has already been decided. Reload the page.'
        : 'This nomination has not been endorsed to the Chief of Hospital. Reload the page.',
    )
  }
  if (await isOwnNomination(nomination, actor)) throw new HttpError(403, 'You cannot pick a nomination you are part of.')

  await inTransaction(async (connection) => {
    const [result] = await connection.query(
      `UPDATE praise_nominations SET status = IF(id = ?, 'awarded', 'not_selected'), coh_decided_by = ?, coh_decided_at = NOW()
       WHERE cycle_id = ? AND category_id = ? AND status = 'endorsed'`,
      [nomination.id, actor.id, nomination.cycle_id, nomination.category_id],
    )
    if (result.affectedRows === 0) throw new HttpError(409, 'This award has already been decided. Reload the page.')
  })
  return listForCoh(nomination.cycle_id)
}

// Change of mind: the COH takes back the winner they picked, and every nominee they decided on in
// that award goes back to endorsed, so they can pick again. Not once the Secretariat has recorded
// the conferment or a release.
async function reopenAward(nominationId) {
  const [[nomination]] = await db.query('SELECT * FROM praise_nominations WHERE id = ?', [nominationId])
  if (!nomination) throw new HttpError(404, 'Nomination not found.')
  if (nomination.status !== 'awarded') throw new HttpError(409, 'This nominee is not the winner of the award. Reload the page.')
  if (isConferred(nomination)) {
    throw new HttpError(409, 'The Secretariat has already recorded the conferment of this award, so the selection can no longer be changed.')
  }
  await inTransaction(async (connection) => {
    const [result] = await connection.query(
      `UPDATE praise_nominations SET status = 'endorsed', coh_decided_by = NULL, coh_decided_at = NULL
       WHERE cycle_id = ? AND category_id = ? AND coh_decided_at IS NOT NULL AND status IN ('awarded', 'not_selected')
         AND conferment_date IS NULL AND plaque_released_on IS NULL AND grant_released_on IS NULL AND grant_amount IS NULL`,
      [nomination.cycle_id, nomination.category_id],
    )
    if (result.affectedRows === 0) throw new HttpError(409, 'This award has changed. Reload the page.')
  })
  return listForCoh(nomination.cycle_id)
}

// COH Choice employees: active permanent (and, separately, COS) employees with at least 3 years in
// the center. Local EMIS data is incomplete, so an employee with no Department work experience in
// their PDS is still offered, marked for checking; only a known shorter service rules them out.
async function listChoiceCandidates() {
  const active = await listActiveEmployees()
  const eligible = active.filter((employee) => ['permanent', 'cos'].includes(employee.employment_status))
  const pds = await getPdsRecords(eligible.map((employee) => employee.id))
  const today = todayString()
  const withService = eligible
    .map((employee) => {
      const service = summarizeService(pds.get(employee.id)?.workExperience ?? [], today)
      return {
        id: employee.id,
        name: employee.name,
        employment_status: employee.employment_status,
        position_title: employee.position_title,
        section_name: employee.section_name,
        years_of_service: service?.years ?? null,
        date_hired: service?.date_hired ?? null,
        service_status: service ? 'passed' : 'unverified',
        meets_service: !service || service.years >= MIN_YEARS_OF_SERVICE,
      }
    })
    .filter((employee) => employee.meets_service)
    .map(({ meets_service: _meets, ...employee }) => employee)
  const sections = (await listSections()).map((section) => ({ id: section.id, name: section.name, division_name: section.division_name }))
  return {
    min_years: MIN_YEARS_OF_SERVICE,
    employees: withService.filter((employee) => employee.employment_status === 'permanent'),
    cos_employees: withService.filter((employee) => employee.employment_status === 'cos'),
    sections,
  }
}

async function setCohChoice(body, actor) {
  const cycle = await getCycle(Number(body?.cycle_id))
  const type = body?.choice_type
  if (!CHOICE_TYPES.includes(type)) throw new HttpError(400, 'Choose a section, an employee or a committee.')
  // No remarks are taken (client request, 2026-12-14); the column stays for older picks.
  const row = { cycle_id: cycle.id, choice_type: type, chosen_by: actor.id, chosen_at: new Date() }

  if (type === 'section') {
    const section = (await listSections()).find((item) => item.id === Number(body.section_id))
    if (!section) throw new HttpError(400, 'Choose an active section.')
    row.section_id = section.id
  } else if (type === 'committee') {
    const name = String(body?.committee_name ?? '').trim()
    if (!name) throw new HttpError(400, 'Enter the name of the committee.')
    if (name.length > 255) throw new HttpError(400, 'The committee name is too long.')
    // Only the name is recorded, no member list (client request, 2026-12-14).
    row.committee_name = name
  } else {
    const status = CHOICE_STATUSES[type]
    const employee = await getEmployee(String(body.employee_id ?? ''))
    if (!employee?.is_active || employee.employment_status !== status) {
      throw new HttpError(400, `Choose an active ${STATUS_LABELS[status]} employee.`)
    }
    if (employee.id === actor.id) throw new HttpError(403, 'You cannot choose yourself.')
    const candidates = await listChoiceCandidates()
    const pool = type === 'employee' ? candidates.employees : candidates.cos_employees
    if (!pool.some((candidate) => candidate.id === employee.id)) {
      throw new HttpError(400, `${employee.name} has under ${MIN_YEARS_OF_SERVICE} years in the center.`)
    }
    row.employee_id = employee.id
  }

  // Change of mind: with replace set, an earlier pick of the same kind is replaced, unless the
  // Secretariat has already recorded its conferment or certificate release.
  await inTransaction(async (connection) => {
    // Locked, as when signing, so a form is never signed with a pick that is being changed.
    await connection.query('SELECT id FROM praise_award_cycles WHERE id = ? FOR UPDATE', [cycle.id])
    const [[existing]] = await connection.query(
      'SELECT * FROM praise_coh_choices WHERE cycle_id = ? AND choice_type = ? FOR UPDATE',
      [cycle.id, type],
    )
    if (existing) {
      if (!body?.replace) throw new HttpError(409, 'This COH Choice for this cycle has already been chosen. Reload the page.')
      if (isConferred(existing)) {
        throw new HttpError(409, 'The Secretariat has already recorded the conferment of this COH Choice, so it can no longer be changed.')
      }
      await connection.query('DELETE FROM praise_coh_choices WHERE id = ?', [existing.id])
    }
    try {
      await connection.query('INSERT INTO praise_coh_choices SET ?', [row])
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'This COH Choice for this cycle has already been chosen. Reload the page.')
      throw error
    }
    await cohChoiceForm.voidForm(connection, cycle.id, type)
  })
  return listForCoh(cycle.id)
}

// The Secretariat decides when the cycle's winners appear on the Dashboard (Hall of Fame); they
// do not appear on their own when the COH picks them (client request, 2026-12-14).
async function setWinnersShown(body, actor) {
  const cycle = await getCycle(Number(body?.cycle_id))
  const shown = Boolean(body?.shown)
  if (shown) {
    const [[winners]] = await db.query("SELECT COUNT(*) AS total FROM praise_nominations WHERE cycle_id = ? AND status = 'awarded'", [cycle.id])
    const [[choices]] = await db.query('SELECT COUNT(*) AS total FROM praise_coh_choices WHERE cycle_id = ?', [cycle.id])
    if (Number(winners.total) + Number(choices.total) === 0) throw new HttpError(409, 'The Chief of Hospital has not picked any winner in this cycle yet.')
  }
  await db.query('UPDATE praise_award_cycles SET winners_shown_at = ?, winners_shown_by = ? WHERE id = ?', [
    shown ? new Date() : null,
    shown ? actor.id : null,
    cycle.id,
  ])
  return listAwarding(cycle.id)
}

// The Secretariat records (or corrects, or clears) when an award was conferred.
async function recordConferment(body, actor) {
  const date = body?.conferment_date ? String(body.conferment_date) : null
  if (date !== null && !ISO_DATE.test(date)) throw new HttpError(400, 'Enter a valid conferment date.')
  const values = [date, date ? actor.id : null, Number(body?.id)]

  if (body?.kind === 'nomination') {
    const [[row]] = await db.query('SELECT cycle_id, status FROM praise_nominations WHERE id = ?', [values[2]])
    if (!row) throw new HttpError(404, 'Nomination not found.')
    if (row.status !== 'awarded') throw new HttpError(409, 'Only an award winner can have a conferment date.')
    await db.query('UPDATE praise_nominations SET conferment_date = ?, conferment_recorded_by = ? WHERE id = ?', values)
    return listAwarding(row.cycle_id)
  }
  if (body?.kind === 'coh_choice') {
    const [[row]] = await db.query('SELECT cycle_id FROM praise_coh_choices WHERE id = ?', [values[2]])
    if (!row) throw new HttpError(404, 'COH Choice not found.')
    await db.query('UPDATE praise_coh_choices SET conferment_date = ?, conferment_recorded_by = ? WHERE id = ?', values)
    return listAwarding(row.cycle_id)
  }
  throw new HttpError(400, 'Choose what the conferment date is for.')
}

module.exports = {
  endorseAward,
  getCohChoices,
  listAwarding,
  listChoiceCandidates,
  listForCoh,
  parseMembers,
  recordConferment,
  reopenAward,
  selectWinner,
  setCohChoice,
  setWinnersShown,
  withdrawEndorsement,
}
