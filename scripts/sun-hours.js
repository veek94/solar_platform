#!/usr/bin/env node
// Refresh the state-capital solar resource table from NASA POWER monthly data.
// Values are horizontal-plane daily irradiation in kWh/m²/day (equivalent to PSH).
const fs = require('node:fs/promises');
const path = require('node:path');

const STATES = [
  ['Abia','Umuahia',5.532,7.486], ['Adamawa','Yola',9.203,12.495], ['Akwa Ibom','Uyo',5.051,7.933],
  ['Anambra','Awka',6.211,7.072], ['Bauchi','Bauchi',10.315,9.844], ['Bayelsa','Yenagoa',4.924,6.264],
  ['Benue','Makurdi',7.732,8.539], ['Borno','Maiduguri',11.832,13.151], ['Cross River','Calabar',4.951,8.325],
  ['Delta','Asaba',6.198,6.733], ['Ebonyi','Abakaliki',6.324,8.113], ['Edo','Benin City',6.335,5.603],
  ['Ekiti','Ado-Ekiti',7.623,5.221], ['Enugu','Enugu',6.458,7.546], ['FCT','Abuja',9.076,7.398],
  ['Gombe','Gombe',10.289,11.167], ['Imo','Owerri',5.489,7.035], ['Jigawa','Dutse',11.759,9.339],
  ['Kaduna','Kaduna',10.523,7.438], ['Kano','Kano',12.002,8.592], ['Katsina','Katsina',12.990,7.601],
  ['Kebbi','Birnin Kebbi',12.453,4.197], ['Kogi','Lokoja',7.802,6.734], ['Kwara','Ilorin',8.496,4.542],
  ['Lagos','Ikeja',6.601,3.351], ['Nasarawa','Lafia',8.493,8.515], ['Niger','Minna',9.613,6.557],
  ['Ogun','Abeokuta',7.147,3.361], ['Ondo','Akure',7.257,5.205], ['Osun','Oshogbo',7.782,4.541],
  ['Oyo','Ibadan',7.377,3.947], ['Plateau','Jos',9.896,8.858], ['Rivers','Port Harcourt',4.815,7.049],
  ['Sokoto','Sokoto',13.062,5.243], ['Taraba','Jalingo',8.893,11.359], ['Yobe','Damaturu',11.747,11.960],
  ['Zamfara','Gusau',12.170,6.664]
];
const stateKey = value => value.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

function monthlyValues(json) {
  const series = json?.properties?.parameter?.ALLSKY_SFC_SW_DWN;
  if (!series || typeof series !== 'object') throw new Error('NASA response did not include ALLSKY_SFC_SW_DWN.');
  const months = Array.from({ length: 12 }, () => []);
  for (const [key, value] of Object.entries(series)) {
    if (!/^\d{6}$/.test(key) || key.endsWith('13')) continue;
    const month = Number(key.slice(4, 6)) - 1;
    const amount = Number(value);
    if (month >= 0 && month < 12 && Number.isFinite(amount) && amount >= 0) months[month].push(amount);
  }
  if (months.some(month => month.length < 8)) throw new Error('NASA response has fewer than eight valid years for one or more months.');
  const means = months.map(month => month.reduce((sum, value) => sum + value, 0) / month.length);
  return { design: Number(Math.min(...means).toFixed(2)), annual: Number((means.reduce((sum, value) => sum + value, 0) / 12).toFixed(2)) };
}

async function main() {
  const states = {};
  const rows = ['state,capital,design_psh,annual_psh,source,period,plane'];
  for (const [state, capital, latitude, longitude] of STATES) {
    const url = new URL('https://power.larc.nasa.gov/api/temporal/monthly/point');
    url.search = new URLSearchParams({ parameters: 'ALLSKY_SFC_SW_DWN', community: 'RE', latitude, longitude, start: '2015', end: '2024', format: 'JSON' });
    const response = await fetch(url, { headers: { 'User-Agent': 'Sunwise state solar resource ETL/1.0' }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`NASA POWER returned HTTP ${response.status} for ${state} (${capital}).`);
    const values = monthlyValues(await response.json());
    states[stateKey(state)] = { ...values, capital, latitude, longitude, source: 'NASA POWER' };
    rows.push([state, capital, values.design, values.annual, 'NASA POWER', '2015-2024', 'horizontal'].join(','));
    console.log(`${state}: design ${values.design}, annual ${values.annual} kWh/m²/day`);
  }
  const root = path.resolve(__dirname, '..');
  const table = { source: 'NASA POWER', period: '2015–2024', parameter: 'ALLSKY_SFC_SW_DWN', plane: 'horizontal', tiltGainApplied: false, updatedAt: new Date().toISOString(), states };
  await fs.writeFile(path.join(root, 'peak-sun-hours.json'), `${JSON.stringify(table, null, 2)}\n`);
  await fs.mkdir(path.join(root, 'docs'), { recursive: true });
  await fs.writeFile(path.join(root, 'docs', 'peak-sun-hours.csv'), `${rows.join('\n')}\n`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { STATES, monthlyValues, stateKey };
