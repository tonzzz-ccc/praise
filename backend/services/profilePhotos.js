// Profile pictures come from EMIS: EMIS saves the file in its own uploads folder and the path in
// users.photo. PRAISE only reads them, so a picture changed in EMIS shows in PRAISE too.
// EMIS_UPLOAD_DIR (backend/.env) is EMIS's uploads folder on this server, e.g.
// C:/emis/backend/uploads. Without it, PRAISE shows initials instead of pictures.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { getEmployeePhotoPath } = require('./emis')
const { HttpError } = require('./nominations')

const IMAGE_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

// The picture's file on disk, only if it is an image inside EMIS's profile folder (so a bad path
// in the database can never point PRAISE at another file).
function photoFile(photoPath) {
  const uploadDir = process.env.EMIS_UPLOAD_DIR?.trim()
  if (!uploadDir || !photoPath || /^https?:/i.test(photoPath)) return null

  const profileDir = path.resolve(uploadDir, 'profile')
  const file = path.resolve(uploadDir, photoPath)
  const type = IMAGE_TYPES[path.extname(file).toLowerCase()]
  if (!type || !file.startsWith(profileDir + path.sep) || !fs.existsSync(file)) return null
  return { file, type }
}

// A short code that changes whenever EMIS saves a new picture (EMIS gives each upload a new file
// name), or null when there is no picture to show. The browser URL carries it, so a changed
// picture is fetched fresh while an unchanged one comes from the cache.
async function getPhotoVersion(employeeId) {
  const photoPath = await getEmployeePhotoPath(employeeId)
  if (!photoFile(photoPath)) return null
  return crypto.createHash('sha256').update(photoPath).digest('hex').slice(0, 12)
}

async function getPhoto(employeeId) {
  const found = photoFile(await getEmployeePhotoPath(employeeId))
  if (!found) throw new HttpError(404, 'No profile picture.')
  return found
}

module.exports = { getPhoto, getPhotoVersion }
