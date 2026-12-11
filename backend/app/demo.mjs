import { plusDays } from './services/calendar.mjs'
import { assetInput } from './services/validation.mjs'

export function demoRecords(today) {
  const entities = [
    'Ovelune Signal Studio', 'Virelume Field Foundry', 'Avenquill Relay Atelier', 'Orivessa Circuit Workshop',
  ]
  const marks = [
    ['VEYLO QUORUM', 'Veylo', 'HK', [9, 42], 'Registered', 26],
    ['VEYLO QUORUM', 'Veylo', 'EU', [9, 42], 'Published', null],
    ['QUORIVANE', 'Quorivane', 'UK', [35, 42], 'Opposition', 411],
    ['SABLE LOOM ARC', 'Sable Loom', 'HK', [18, 25], 'Registered', 68],
    ['SABLE LOOM ARC', 'Sable Loom', 'SG', [18, 25], 'Examination', null],
    ['LUMEVETRA', 'Lumevetra', 'EU', [9, 38], 'Registered', 102],
    ['LUMEVETRA', 'Lumevetra', 'US', [9, 38, 42], 'Filed', null],
    ['ORIVANE TRACE', 'Orivane', 'HK', [35], 'Renewed', 767],
    ['TESSAVI LOOM', 'Tessavi', 'JP', [16, 41], 'Registered', -8],
    ['GLASSNUB RELAY', 'Glassnub', 'UK', [42], 'Draft', null],
    ['VELIMOSS CIRCUIT', 'Velimoss', 'EU', [9, 42], 'Registered', 504],
    ['GLASSNUB RELAY', 'Glassnub', 'US', [9, 42], 'Rejected', null],
    ['EVOQUILLA FIELD', 'Evoquilla', 'SG', [35], 'Expired', -33],
    ['TESSAVI LOOM', 'Tessavi', 'HK', [16, 41], 'Registered', 93],
  ]
  const domains = [
    ['veylo-quorum.test', 'Nebuloom Registrar Lab', 'Registered', 'Renewal requested', 12],
    ['quorivane-shell.test', 'Orelith Zone Workshop', 'Registered', 'Manual', 44],
    ['sable-loom-arc.invalid', 'Nebuloom Registrar Lab', 'Renewed', 'Renewed', 212],
    ['lumevetra-gateway.test', 'Orelith Zone Workshop', 'Registered', 'Auto-renew enabled', 31],
    ['orivane-redirect.invalid', 'Ceralune Domain Studio', 'Expired', 'Do not renew', -16],
    ['glassnub-relay.test', 'Ceralune Domain Studio', 'Draft', 'Unconfirmed', null],
    ['tessavi-materials.test', 'Nebuloom Registrar Lab', 'Registered', 'Manual', 95],
  ]
  const assets = [
    ...marks.map(([name, brand, jurisdiction, nice_classes, status, days], index) => assetInput('trademark', {
      name, brand, jurisdiction, nice_classes, status, owner: entities[index % entities.length],
      applicant: entities[index % entities.length], application_number: status === 'Draft' ? '' : 'SYN-' + jurisdiction + '-A' + (100 + index),
      registration_number: days === null ? '' : 'SYN-' + jurisdiction + '-R' + (200 + index),
      filing_date: status === 'Draft' ? '' : plusDays(today, -560 - index * 9),
      registration_date: days === null ? '' : plusDays(today, -340 - index * 7),
      expiry_date: days === null ? '' : plusDays(today, days),
    })),
    ...domains.map(([name, registrar, status, renewal_status, days], index) => assetInput('domain', {
      name, registrar, status, renewal_status, owner: entities[index % entities.length],
      registration_date: days === null ? '' : plusDays(today, -220 - index * 13),
      expiry_date: days === null ? '' : plusDays(today, days),
      technical_notes: 'Synthetic Demo Data. The reserved test domain illustrates ownership and renewal tracking.',
    })),
  ]
  return {
    assets, tasks: [
      { title: 'Review opposition response inputs', kind: 'dispute', due: plusDays(today, 9), asset: 'QUORIVANE',
        note: 'Synthetic Demo Data. The date is an internal follow-up.' },
      { title: 'Confirm renewal contact', kind: 'reminder', due: plusDays(today, -2), asset: 'quorivane-shell.test',
        note: 'Synthetic Demo Data. Contact verification exercise.' },
      { title: 'Reconcile delivery proof', kind: 'task', due: plusDays(today, 5), asset: 'LUMEVETRA',
        note: 'Synthetic Demo Data. Verify the test evidence list.' },
    ],
  }
}
