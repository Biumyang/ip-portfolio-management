export function localDate(zone, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]))
  return [parts.year, parts.month, parts.day].join('-')
}

export function plusDays(date, days) {
  const instant = new Date(date + 'T00:00:00Z')
  instant.setUTCDate(instant.getUTCDate() + days)
  return instant.toISOString().slice(0, 10)
}

function phase(asset, label, due) {
  return { id: ['asset', asset.id, asset.expiry_date, label].join(':'), due,
    kind: label === 'expiry' ? 'expiry' : 'renewal', phase: label, title: asset.name, asset_id: asset.id,
    synthetic: asset.synthetic, note: '', expiry: asset.expiry_date, asset_kind: asset.kind }
}

export function deriveDeadlines(assets, settings) {
  return assets.flatMap((asset) => {
    if (asset.status === 'Rejected' || !asset.expiry_date) return []
    const prefix = asset.kind === 'trademark' ? 'mark' : 'domain'
    // These dates are planning offsets from the recorded expiry.
    return [
      phase(asset, 'lead', plusDays(asset.expiry_date, -settings[prefix + '_lead'])),
      phase(asset, 'urgent', plusDays(asset.expiry_date, -settings[prefix + '_urgent'])),
      phase(asset, 'expiry', asset.expiry_date),
    ]
  })
}

export function deadlineState(due, today, done) {
  if (done) return 'done'
  if (due < today) return 'overdue'
  return due === today ? 'today' : 'upcoming'
}
