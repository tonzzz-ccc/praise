// The official nomination form (one per award, as the MTRC paper forms), filled in from a
// nomination and returned as a PDF for the Secretariat's Validation viewer. The nominator's name
// and e-signature come straight from EMIS (users, user_signatures); nothing is stored.
const fs = require('fs')
const path = require('path')
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib')
const { CRITERIA_KEYS, canViewAsCommittee, getNomination, getNominationRow, listCategories } = require('./nominations')
const { getActiveSignature, getEmployee, listSections } = require('./emis')

// Blank MTRC letterhead (header logos and footer bar), 8.5 x 13 in, drawn behind every page.
const LETTERHEAD = fs.readFileSync(path.join(__dirname, '..', 'assets', 'nomination-letterhead.pdf'))

const PAGE = { width: 612, height: 936 }
const TOP = PAGE.height - 112 // first line under the letterhead header
const BOTTOM = 80 // keep clear of the letterhead footer
const TEXT = { left: 90, right: 522 } // title, description and nominee fields
const TABLE = { left: 40, columns: [155, 240, 137] }
const PAD = 6
const MIN_ROW = 72
const BLACK = rgb(0, 0, 0)

const CRITERION_LABELS = {
  achievements: 'Achievements and Contributions',
  method: 'The way the achievements and contributions were attained is described.',
  impact: 'Impact',
  behavioral_indicators: 'Behavioral Indicators:',
}
const DOCUMENT_TYPE_LABELS = {
  nomination_form: 'Nomination form',
  ipcr: 'IPCR',
  dpcr: 'DPCR',
  opcr: 'OPCR',
  award_commendation: 'Award or commendation',
  publication: 'Publication',
  photo: 'Photo',
  testimonial: 'Testimonial',
  other: 'Other',
}
const APPLIES_TO_LABELS = { permanent: 'Permanent', cos: 'Contract of Service', both: 'Permanent and Contract of Service' }

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : ''

// The standard PDF fonts only cover Windows-1252, so any other character is replaced.
function makeSafe(font) {
  const cache = new Map()
  const ok = (char) => {
    if (!cache.has(char)) {
      try {
        font.encodeText(char)
        cache.set(char, true)
      } catch {
        cache.set(char, false)
      }
    }
    return cache.get(char)
  }
  return (text) =>
    [...String(text ?? '').replace(/\r/g, '').replace(/\t/g, '    ')].map((char) => (char === '\n' || ok(char) ? char : '?')).join('')
}

// Splits text into lines that fit `width` (the first line can be narrower), keeping paragraphs.
function wrap(text, font, size, width, firstWidth = width) {
  const lines = []
  const fits = (line) => font.widthOfTextAtSize(line, size) <= (lines.length === 0 ? firstWidth : width)
  for (const paragraph of String(text).split('\n')) {
    let line = ''
    for (const word of paragraph.split(/ +/)) {
      const candidate = line ? `${line} ${word}` : word
      if (fits(candidate)) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      // A word longer than the line is broken by character.
      line = ''
      for (const char of word) {
        if (line && !fits(line + char)) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

async function loadFormData(nominationId, actor) {
  // Whoever may see the nomination can see its form, and so can the committee members screening it
  // (not in an award they are excluded from).
  const nomination = (await canViewAsCommittee(await getNominationRow(nominationId), actor))
    ? await getNomination(nominationId)
    : await getNomination(nominationId, actor)
  const categories = await listCategories()
  const category = categories.find((item) => item.id === nomination.category_id)
  const tier = category.tiers.find((item) => item.id === nomination.tier_id)

  let nominee
  if (nomination.section_id) {
    const section = (await listSections()).find((item) => item.id === nomination.section_id)
    nominee = { section: section?.name ?? nomination.nominee_name, division: section?.division_name ?? '' }
  } else {
    const employee = await getEmployee(nomination.employee_id)
    nominee = {
      name: employee?.name ?? nomination.nominee_name,
      position: employee?.position_title ?? '',
      unit: [employee?.section_name, employee?.division_name].filter(Boolean).join(' / '),
    }
  }

  // The nominator's name and signature come from EMIS; a private person or organization
  // (Secretariat-encoded paper nomination) has a name only.
  let nominator = { name: nomination.nominator_name ?? '', signature: null }
  if (nomination.nominator_employee_id) {
    const employee = await getEmployee(nomination.nominator_employee_id)
    nominator = {
      name: employee?.name ?? nomination.nominator_display_name ?? '',
      signature: await getActiveSignature(nomination.nominator_employee_id),
    }
  }

  return { nomination, category, tier, nominee, nominator }
}

async function buildNominationForm(nominationId, actor) {
  const { nomination, category, tier, nominee, nominator } = await loadFormData(nominationId, actor)

  const doc = await PDFDocument.create()
  doc.setTitle(`Nomination No. ${nomination.id} - ${category.name}`)
  doc.setProducer('PRAISE')
  const [letterhead] = await doc.embedPdf(LETTERHEAD, [0])
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const boldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique)
  const dingbats = await doc.embedFont(StandardFonts.ZapfDingbats)
  const safe = makeSafe(regular)

  let page
  let y
  const newPage = () => {
    page = doc.addPage([PAGE.width, PAGE.height])
    page.drawPage(letterhead, { x: 0, y: 0, width: PAGE.width, height: PAGE.height })
    y = TOP
  }
  newPage()

  const text = (value, x, top, font, size) => page.drawText(safe(value), { x, y: top, font, size, color: BLACK })
  const centered = (value, font, size, left, width, top) =>
    text(value, left + (width - font.widthOfTextAtSize(safe(value), size)) / 2, top, font, size)

  // Title and category, as on the paper form.
  const level = tier && /level/i.test(tier.tier_label) ? tier.tier_label : null
  const awardTitle = level && category.name.endsWith(level) ? category.name.slice(0, -level.length).trim() : category.name
  const subtitle =
    category.nominee_type === 'section'
      ? '(Section/Committee Category)'
      : `(Individual Category - ${APPLIES_TO_LABELS[category.applies_to] ?? 'Permanent'})`
  centered(`Nomination Form for ${awardTitle}`, bold, 12, 0, PAGE.width, y)
  y -= 15
  const levelText = level ? ` - ${level.toUpperCase()}` : ''
  const subtitleWidth = regular.widthOfTextAtSize(subtitle, 10) + bold.widthOfTextAtSize(levelText, 10)
  const subtitleX = (PAGE.width - subtitleWidth) / 2
  text(subtitle, subtitleX, y, regular, 10)
  if (levelText) text(levelText, subtitleX + regular.widthOfTextAtSize(subtitle, 10), y, bold, 10)
  y -= 30

  // Description, with the bold "DESCRIPTION:" lead-in on the first line.
  const lead = 'DESCRIPTION: '
  const leadWidth = boldItalic.widthOfTextAtSize(lead, 10)
  const descriptionLines = wrap(safe(category.description ?? ''), regular, 10, TEXT.right - TEXT.left, TEXT.right - TEXT.left - leadWidth)
  text(lead, TEXT.left, y, boldItalic, 10)
  descriptionLines.forEach((line, index) => {
    text(line, index === 0 ? TEXT.left + leadWidth : TEXT.left, y, regular, 10)
    y -= 12.5
  })
  y -= 14

  // Nominee fields: a bold label, then the value on an underline.
  const field = (label, value, left, right) => {
    text(label, left, y, bold, 10)
    const start = left + bold.widthOfTextAtSize(label, 10) + 4
    page.drawLine({ start: { x: start, y: y - 2 }, end: { x: right, y: y - 2 }, thickness: 0.6, color: BLACK })
    let size = 10
    const value_ = safe(value)
    while (size > 6.5 && regular.widthOfTextAtSize(value_, size) > right - start - 4) size -= 0.5
    let shown = value_
    while (shown.length > 1 && regular.widthOfTextAtSize(shown, size) > right - start - 4) shown = `${shown.slice(0, -2)}…`
    text(shown, start + 2, y, regular, size)
  }
  const date = formatDate(nomination.submitted_at ?? nomination.created_at)
  if (category.nominee_type === 'section') {
    field('SECTION/COMMITTEE/UNIT:', nominee.section, TEXT.left, TEXT.right)
    y -= 22
    field('DIVISION:', nominee.division, TEXT.left, 360)
    field('DATE:', date, 368, TEXT.right)
  } else {
    field('NAME OF NOMINEE:', nominee.name, TEXT.left, 360)
    field('DATE:', date, 368, TEXT.right)
    y -= 22
    // Side by side as on the paper form, or one per line when the section and division are long.
    const unitRoom = TEXT.right - 298 - bold.widthOfTextAtSize('SECTION/DIVISION:', 10) - 8
    if (regular.widthOfTextAtSize(safe(nominee.unit), 9) <= unitRoom) {
      field('POSITION:', nominee.position, TEXT.left, 290)
      field('SECTION/DIVISION:', nominee.unit, 298, TEXT.right)
    } else {
      field('POSITION:', nominee.position, TEXT.left, TEXT.right)
      y -= 22
      field('SECTION/DIVISION:', nominee.unit, TEXT.left, TEXT.right)
    }
  }
  y -= 26

  // Criteria table. Each cell is a list of lines; a row too tall for the page continues on the next.
  const widths = TABLE.columns
  const lefts = widths.map((_, index) => TABLE.left + widths.slice(0, index).reduce((sum, width) => sum + width, 0))
  const lineHeight = (line) => line.size * 1.3
  const cellLines = (value, font, size, width, align = 'left') =>
    wrap(safe(value), font, size, width - PAD * 2).map((line) => ({ text: line, font, size, align }))

  const drawRow = (columns, { center = false, minHeight = 0 } = {}) => {
    const next = columns.map(() => 0)
    let first = true
    while (columns.some((lines, index) => next[index] < lines.length) || first) {
      const available = y - BOTTOM - PAD * 2
      if (available < 40) {
        newPage()
        continue
      }
      // Takes as many lines of each column as fit on this page.
      const chunks = columns.map((lines, index) => {
        const taken = []
        let height = 0
        while (next[index] < lines.length && height + lineHeight(lines[next[index]]) <= available) {
          height += lineHeight(lines[next[index]])
          taken.push(lines[next[index]])
          next[index] += 1
        }
        return { taken, height }
      })
      const done = columns.every((lines, index) => next[index] >= lines.length)
      const content = Math.max(...chunks.map((chunk) => chunk.height))
      const height = Math.min(Math.max(content + PAD * 2, first && done ? minHeight : 0), y - BOTTOM)

      chunks.forEach(({ taken, height: chunkHeight }, index) => {
        const width = widths[index]
        page.drawRectangle({ x: lefts[index], y: y - height, width, height, borderColor: BLACK, borderWidth: 0.75 })
        // The criterion label is centred in its cell when the whole row fits on one page.
        let top = y - PAD - (center && index === 0 && first && done ? (height - PAD * 2 - chunkHeight) / 2 : 0)
        for (const line of taken) {
          top -= lineHeight(line)
          const baseline = top + line.size * 0.3
          if (line.check) page.drawText('✔', { x: lefts[index] + PAD, y: baseline, font: dingbats, size: line.size - 1, color: BLACK })
          const indent = line.indent ?? 0
          const lineWidth = line.font.widthOfTextAtSize(line.text, line.size)
          const x =
            line.align === 'center' ? lefts[index] + (width - lineWidth) / 2 : lefts[index] + PAD + indent
          page.drawText(line.text, { x, y: baseline, font: line.font, size: line.size, color: BLACK })
        }
      })
      y -= height
      first = false
      if (!done) newPage()
    }
  }

  drawRow(
    ['CRITERIA', 'JUSTIFICATIONS', 'EVIDENCES'].map((heading, index) => cellLines(heading, bold, 10, widths[index], 'center')),
    { minHeight: 24 },
  )

  for (const key of CRITERIA_KEYS) {
    let label = cellLines(CRITERION_LABELS[key], bold, 10, widths[0], 'center')
    if (key === 'behavioral_indicators') {
      const indicators = (category.behavioral_indicators ?? []).flatMap((indicator) =>
        wrap(safe(indicator), regular, 9, widths[0] - PAD * 2 - 14).map((line, index) => ({
          text: line,
          font: regular,
          size: 9,
          indent: 14,
          check: index === 0,
        })),
      )
      label = [...label, { text: '', font: regular, size: 4 }, ...indicators]
    }
    const justification = cellLines(nomination.form_responses?.[key]?.justification ?? '', regular, 9.5, widths[1])
    const documents = nomination.documents.filter((document) => document.criterion === key)
    const evidences = documents.length
      ? documents.flatMap((document, index) => [
          ...(index > 0 ? [{ text: '', font: regular, size: 4 }] : []),
          ...cellLines(document.file_name, regular, 8.5, widths[2]),
          ...cellLines(`(${DOCUMENT_TYPE_LABELS[document.doc_type] ?? 'Other'})`, regular, 8, widths[2]),
        ])
      : cellLines('None attached', regular, 8.5, widths[2])
    drawRow([label, justification, evidences], { center: key !== 'behavioral_indicators', minHeight: MIN_ROW })
  }

  // Nominator: e-signature over the printed name.
  if (y - BOTTOM < 120) newPage()
  y -= 34
  text('NOMINATOR:', TEXT.left, y, bold, 10)
  y -= 58
  const line = { left: TEXT.left, right: 302 }
  if (nominator.signature) {
    try {
      const image = /png/i.test(nominator.signature.mime_type ?? '')
        ? await doc.embedPng(nominator.signature.image)
        : await doc.embedJpg(nominator.signature.image)
      const scale = Math.min(150 / image.width, 46 / image.height, 1)
      const width = image.width * scale
      page.drawImage(image, { x: (line.left + line.right - width) / 2, y: y + 6, width, height: image.height * scale })
    } catch {
      // An unreadable image is left out; the printed name still shows.
    }
  }
  centered(nominator.name.toUpperCase(), bold, 10, line.left, line.right - line.left, y + 3)
  page.drawLine({ start: { x: line.left, y: y }, end: { x: line.right, y: y }, thickness: 0.75, color: BLACK })
  text('Signature Over Printed Name', line.left, y - 12, regular, 10)

  // Which e-signature went on the form, for the audit trail (services/signatureAudit.js).
  const signatureUse =
    nominator.signature && nomination.nominator_employee_id
      ? {
          signature_id: nominator.signature.id,
          signature_version: nominator.signature.version_number,
          image_hash: nominator.signature.image_hash,
          signer_id: nomination.nominator_employee_id,
          document_type: 'nomination_form',
          document_id: String(nomination.id),
          document_ref: `Nomination No. ${nomination.id} - ${category.name}`,
        }
      : null
  return { bytes: await doc.save(), fileName: `Nomination ${nomination.id} - ${category.name}.pdf`, signatureUse }
}

module.exports = { buildNominationForm, makeSafe, wrap }
