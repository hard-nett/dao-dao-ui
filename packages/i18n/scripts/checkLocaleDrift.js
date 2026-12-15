#!/usr/bin/env node
// Static drift check: compare each locale's translation.json against English.
//
// Reports missing keys (present in en, absent in locale), extra keys (present in
// locale, absent in en), and keys whose value is still identical to English.

const fs = require('fs')
const path = require('path')

const defaultLocalesDir = path.resolve(__dirname, '../locales')
const argv = process.argv.slice(2)
const hasFlag = (flag) => argv.includes(flag)
const flagValue = (flag) => {
  const index = argv.indexOf(flag)
  return index >= 0 ? argv[index + 1] : undefined
}

const help = () => {
  console.log(`Usage: node ./scripts/checkLocaleDrift.js [options]

Static drift report comparing locale translation.json files against English.

Options:
  --locales <codes>       Comma-separated locale codes (default: all locales)
  --source <code>         Source locale (default: en)
  --locales-dir <dir>     Locales directory (default: ../locales)
  --json                  Print machine-readable JSON
  --markdown              Print a Markdown table
  --output <path>         Write the report to a file
  --reports-dir <dir>     Write per-locale Markdown reports with definitions
  --quiet                 Suppress stdout when --output is used
  --fail-on-drift         Exit 1 if any selected locale has missing/extra keys
  --help                  Show this help
`)
}

if (hasFlag('--help') || hasFlag('-h')) {
  help()
  process.exit(0)
}

const localesDir = path.resolve(flagValue('--locales-dir') || defaultLocalesDir)
const sourceLocale = flagValue('--source') || 'en'
const onlyLocales = (flagValue('--locales') || '')
  .split(',')
  .map((locale) => locale.trim())
  .filter(Boolean)
const outputPath = flagValue('--output')
const reportsDir = flagValue('--reports-dir')
  ? path.resolve(flagValue('--reports-dir'))
  : undefined
const jsonOutput = hasFlag('--json')
const markdownOutput = hasFlag('--markdown')
const quiet = hasFlag('--quiet')
const failOnDrift = hasFlag('--fail-on-drift')
const shouldIncludeKeys = !markdownOutput

const availableLocales = fs
  .readdirSync(localesDir)
  .filter((locale) =>
    fs.existsSync(path.join(localesDir, locale, 'translation.json')),
  )
  .sort()

for (const locale of onlyLocales) {
  if (!availableLocales.includes(locale)) {
    console.error(`Unknown locale ${JSON.stringify(locale)} in ${localesDir}`)
    process.exit(1)
  }
}

if (!availableLocales.includes(sourceLocale)) {
  console.error(`Source locale ${JSON.stringify(sourceLocale)} not found in ${localesDir}`)
  process.exit(1)
}

const selectedLocales = (
  onlyLocales.length
    ? onlyLocales
    : availableLocales.filter((locale) => locale !== sourceLocale)
).filter((locale) => locale !== sourceLocale)

const flatten = (value, prefix = '', out = new Map()) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out)
    }
  } else {
    out.set(prefix, value)
  }
  return out
}

const readLocale = (locale) =>
  flatten(
    JSON.parse(
      fs.readFileSync(
        path.join(localesDir, locale, 'translation.json'),
        'utf8',
      ),
    ),
  )

const formatValue = (value) => JSON.stringify(value)

const groupByTopLevel = (keys) => {
  const groups = new Map()
  for (const key of keys) {
    const top = key.split('.')[0]
    const group = groups.get(top) || []
    group.push(key)
    groups.set(top, group)
  }
  return groups
}

const renderDefinitionSections = (heading, keys, describe) => {
  if (keys.length === 0) return [`## ${heading} (0)`, '']
  const lines = [`## ${heading} (${keys.length})`, '']
  for (const [top, group] of [...groupByTopLevel(keys).entries()].sort(
    ([left], [right]) => left.localeCompare(right),
  )) {
    lines.push(`### ${top} (${group.length})`, '')
    for (const key of group) {
      lines.push(`- \`${key}\` — ${describe(key)}`)
    }
    lines.push('')
  }
  return lines
}

const renderLocaleReport = ({ locale, result, sourceEntries, localeEntries }) => {
  const lines = [
    `# Locale drift report: \`${locale}\``,
    '',
    `Source locale: \`${sourceLocale}\` (${sourceEntries.size} leaf keys).`,
    `Locale: \`${locale}\` (${localeEntries.size} leaf keys).`,
    '',
    `- Missing keys: **${result.missingCount}**`,
    `- Extra keys (not in \`${sourceLocale}\`): **${result.extraCount}**`,
    `- Same value as \`${sourceLocale}\`: **${result.sameAsEnglishCount}**`,
    '',
  ]

  lines.push(
    ...renderDefinitionSections(
      `Missing keys`,
      result.missingKeys,
      (key) => `${sourceLocale}: ${formatValue(sourceEntries.get(key))}`,
    ),
  )
  lines.push(
    ...renderDefinitionSections(
      `Same value as ${sourceLocale}`,
      result.sameAsEnglishKeys,
      (key) => `${locale}: ${formatValue(localeEntries.get(key))}`,
    ),
  )
  lines.push(
    ...renderDefinitionSections(
      `Extra keys (not in ${sourceLocale})`,
      result.extraKeys,
      (key) => `${locale}: ${formatValue(localeEntries.get(key))}`,
    ),
  )
  return `${lines.join('\n').trimEnd()}\n`
}

const writeReports = () => {
  if (!reportsDir) return
  fs.mkdirSync(reportsDir, { recursive: true })
  const indexLines = [
    `# Locale drift reports`,
    '',
    `Source locale: \`${sourceLocale}\` (${sourceEntries.size} leaf keys).`,
    '',
    '| Locale | Keys | Missing | Extra | Same as English | Report |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
  ]
  for (const locale of selectedLocales) {
    const result = results[locale]
    const localeEntries = localeEntryCache.get(locale)
    fs.writeFileSync(
      path.join(reportsDir, `${locale}.md`),
      renderLocaleReport({ locale, result, sourceEntries, localeEntries }),
    )
    indexLines.push(
      `| ${locale} | ${result.keys} | ${result.missingCount} | ${result.extraCount} | ${result.sameAsEnglishCount} | [${locale}.md](./${locale}.md) |`,
    )
  }
  indexLines.push('')
  fs.writeFileSync(path.join(reportsDir, 'index.md'), indexLines.join('\n'))
  console.error(
    `Wrote ${selectedLocales.length} locale drift reports to ${reportsDir}`,
  )
}

const sourceEntries = readLocale(sourceLocale)
const sourceKeys = [...sourceEntries.keys()]
const localeEntryCache = new Map()

const results = {}
let driftLocales = 0
for (const locale of selectedLocales) {
  const localeEntries = readLocale(locale)
  localeEntryCache.set(locale, localeEntries)
  const missing = sourceKeys
    .filter((key) => !localeEntries.has(key))
    .sort()
  const extra = [...localeEntries.keys()]
    .filter((key) => !sourceEntries.has(key))
    .sort()
  const sameAsEnglish = [...localeEntries.entries()]
    .filter(
      ([key, value]) =>
        sourceEntries.has(key) &&
        typeof value === 'string' &&
        value.trim().length > 0 &&
        value === sourceEntries.get(key),
    )
    .map(([key]) => key)
    .sort()
  const missingByTopLevel = {}
  for (const key of missing) {
    const top = key.split('.')[0]
    missingByTopLevel[top] = (missingByTopLevel[top] || 0) + 1
  }
  if (missing.length > 0 || extra.length > 0) driftLocales += 1
  results[locale] = {
    locale,
    keys: localeEntries.size,
    missingCount: missing.length,
    extraCount: extra.length,
    sameAsEnglishCount: sameAsEnglish.length,
    missingByTopLevel,
    ...(shouldIncludeKeys || reportsDir
      ? { missingKeys: missing, extraKeys: extra, sameAsEnglishKeys: sameAsEnglish }
      : {}),
  }
}

writeReports()

let output
if (jsonOutput) {
  output = JSON.stringify(
    {
      sourceLocale,
      sourceKeys: sourceEntries.size,
      locales: results,
    },
    null,
    2,
  )
} else if (markdownOutput) {
  const lines = [
    `# Locale drift report`,
    '',
    `Source locale: \`${sourceLocale}\` (${sourceEntries.size} leaf keys).`,
    '',
    '| Locale | Keys | Missing | Extra | Same as English |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.values(results).map(
      (result) =>
        `| ${result.locale} | ${result.keys} | ${result.missingCount} | ${result.extraCount} | ${result.sameAsEnglishCount} |`,
    ),
  ]
  output = lines.join('\n')
} else {
  const lines = [
    `Locale drift report (source: ${sourceLocale}, ${sourceEntries.size} leaf keys)`,
    '',
    'locale  keys  missing  extra  same-as-en',
    ...Object.values(results).map(
      (result) =>
        `${result.locale.padEnd(6)} ${String(result.keys).padStart(5)} ${String(
          result.missingCount,
        ).padStart(8)} ${String(result.extraCount).padStart(6)} ${String(
          result.sameAsEnglishCount,
        ).padStart(10)}`,
    ),
  ]
  output = lines.join('\n')
}

if (outputPath) {
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true })
  fs.writeFileSync(outputPath, `${output}\n`)
  if (quiet) {
    // Only write the file.
  } else {
    console.log(output)
  }
} else {
  console.log(output)
}

if (failOnDrift && driftLocales > 0) {
  console.error(
    `\nLocale drift detected in ${driftLocales}/${selectedLocales.length} locale(s).`,
  )
  process.exit(1)
}
