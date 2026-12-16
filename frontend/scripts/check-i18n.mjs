// T31: vi and en have the same keys, every key used in the code exists, and everything the API can
// send (error codes, enum values) has a translation. Run: npm run check:i18n  (Node >= 22.6)
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import en from '../src/i18n/en.ts'
import vi from '../src/i18n/vi.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const flatten = (o, prefix = '') =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [prefix + k] : flatten(v, `${prefix}${k}.`)))
const files = (dir, ext) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__pycache__' ? [] : files(path, ext)
    return ext.test(name) ? [path] : []
  })

const viKeys = new Set(flatten(vi))
const enKeys = new Set(flatten(en))
const problems = []
for (const k of viKeys) if (!enKeys.has(k)) problems.push(`missing in en: ${k}`)
for (const k of enKeys) if (!viKeys.has(k)) problems.push(`missing in vi: ${k}`)

for (const file of files(join(root, 'src'), /\.tsx?$/)) {
  for (const [, key] of readFileSync(file, 'utf8').matchAll(/\bt\(\s*'([\w.]+)'/g)) {
    if (!viKeys.has(key)) problems.push(`unknown key ${key} in ${file.slice(root.length)}`)
  }
}

const backend = files(join(root, '..', 'backend', 'app'), /\.py$/)
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
const codes = new Set(
  [...backend.matchAll(/(?:AppError\(\s*\d{3},|conflict\(|forbidden\()\s*"([A-Z_]+)"/g)].map((m) => m[1]),
)
for (const code of codes) if (!viKeys.has(`errors.${code}`)) problems.push(`untranslated error code: ${code}`)

const ENUMS = {
  EncounterStatus: 'encStatus', OrderStatus: 'orderStatus', DispositionType: 'disposition', HistoryCategory: 'history',
  HistoryStatus: 'history', DiagnosisType: 'diagnosis', Gender: 'gender', ParaclinicalType: 'paraType',
  AccountStatus: 'account',
}
const models = readFileSync(join(root, '..', 'backend', 'app', 'models.py'), 'utf8')
for (const [name, section] of Object.entries(ENUMS)) {
  const body = models.match(new RegExp(`class ${name}\\(StrEnum\\):\\r?\\n((?:    .+\\r?\\n)+)`))?.[1]
  if (!body) problems.push(`enum not found: ${name}`)
  for (const [, value] of body?.matchAll(/= "(\w+)"/g) ?? []) {
    if (!viKeys.has(`${section}.${value}`)) problems.push(`untranslated ${name} value: ${value}`)
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`i18n ok: ${viKeys.size} keys, ${codes.size} error codes`)
