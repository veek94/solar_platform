(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SunwiseSampleProject = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function createSampleProject(sizing) {
    if (!sizing?.sizeSystem) throw new TypeError('The shared sizing engine is required to build the sample project.');
    const panel = { id: 'sample-panel', wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029 };
    const inverter = { id: 'sample-inverter', ratedVa: 2000, surgeVa: 4000, systemV: 24, costKobo: 1,
      vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 6000 };
    const catalog = {
      inverters: [inverter, { ...inverter, id: 'sample-inverter-5kva', ratedVa: 5000, surgeVa: 10000, systemV: 48 }],
      batteries: [
        { id: 'sample-battery-24v', chemistry: 'lifepo4', moduleV: 24, moduleAh: 100, maxDischargeA: 100, costKobo: 100 },
        { id: 'sample-battery-48v', chemistry: 'lifepo4', moduleV: 48, moduleAh: 100, maxDischargeA: 100, costKobo: 180 }
      ],
      panels: [panel],
      cableTable: [{ csa: 16, ampacity: 130 }, { csa: 35, ampacity: 200 }, { csa: 70, ampacity: 300 }]
    };
    const appliances = [
      { name: 'Freezer', qty: 1, watts: 150, isMotor: true, surgeMult: 5, hoursPerDay: 24, hoursInWindow: 6 },
      { name: 'Fan', qty: 2, watts: 60, isMotor: true, surgeMult: 2, hoursPerDay: 8, hoursInWindow: 6 },
      { name: 'Television', qty: 1, watts: 100, isMotor: false, hoursPerDay: 6, hoursInWindow: 4 },
      { name: 'LED bulb', qty: 4, watts: 10, isMotor: false, hoursPerDay: 6, hoursInWindow: 4 }
    ];
    const input = { mode: 'detailed', appliances, window: { start: 18, end: 24 }, chemistry: 'lifepo4', psh: 4.5, offGrid: false, cableLengthM: 3 };
    return { input, appliances, catalog, result: sizing.sizeSystem(input, catalog) };
  }

  function pdfEscape(value) {
    return String(value).replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, '-');
  }

  function createSampleQuotePdf(result, catalog) {
    if (!result?.ok || !result.inverter || !result.bank || !result.array) {
      throw new TypeError('A complete sample sizing result is required to create the sample quotation.');
    }
    const battery = catalog.batteries.find(item => item.id === result.bank.battery);
    const panel = catalog.panels.find(item => item.id === result.array.panel);
    if (!battery || !panel) throw new TypeError('The sample component details are missing.');

    const lines = [];
    const text = (value, x, y, size = 11, color = '0.10 0.22 0.17') => {
      lines.push(`${color} rg BT /F1 ${size} Tf ${x} ${y} Td (${pdfEscape(value)}) Tj ET`);
    };
    lines.push('0.08 0.22 0.17 rg 0 755 595 87 re f');
    text('SUNWISE  |  SAMPLE QUOTATION PREVIEW', 42, 805, 18, '1 1 1');
    text('Illustrative project generated from the landing page sample survey.', 42, 780, 10, '0.88 0.94 0.88');
    text('Project scope', 42, 724, 14);
    text('Appliance survey: 1 freezer, 2 fans, 1 television and 4 LED bulbs.', 42, 701);
    text(`Daily energy ${ (result.loads.dailyWh / 1000).toFixed(1) } kWh  |  Peak load ${(result.loads.peakW / 1000).toFixed(1)} kW  |  Backup energy ${(result.loads.backupWh / 1000).toFixed(1)} kWh`, 42, 681, 10);
    text('Preliminary equipment schedule', 42, 640, 14);
    text(`1 x Hybrid inverter, ${(result.inverter.ratedVa / 1000).toFixed(1)} kVA, ${result.inverter.systemV} V system`, 42, 613);
    text(`${result.bank.modules} x LiFePO4 battery module, ${battery.moduleV} V / ${battery.moduleAh} Ah (${(result.bank.actualWh / 1000).toFixed(1)} kWh bank)`, 42, 591);
    text(`${result.array.panels} x ${panel.wp} W solar panels (${(result.array.arrayWp / 1000).toFixed(1)} kWp array)`, 42, 569);
    text(`Preliminary battery-side breaker: ${result.breaker?.standardA ?? 'not sized'} A`, 42, 547);
    text(`Preliminary PV string protection: ${result.pvProtection?.standardA ?? 'not sized'} A`, 42, 525);
    text(`Battery cable estimate: ${result.cable?.chosen?.csa ?? 'not sized'} mm2 at an assumed 3 m one-way run`, 42, 503);
    text('Sizing basis', 42, 462, 14);
    text(`Sizing engine ${result.sizingVersion}  |  Peak sun-hours 4.5/day  |  PV performance 75%`, 42, 439, 10);
    text('Battery usable capacity assumption 80%  |  Inverter headroom 25%', 42, 419, 10);
    text('This is an illustrative sample only. It is not an installer-issued customer quote.', 42, 375, 10, '0.45 0.32 0.10');
    text('Equipment and quantities are generated from the same fixed sample project as the', 42, 356, 10, '0.45 0.32 0.10');
    text('figures on the Sunwise landing page. Prices are omitted; real quotes use installer', 42, 337, 10, '0.45 0.32 0.10');
    text('inventory and must be reviewed for site conditions, compatibility and local codes.', 42, 318, 10, '0.45 0.32 0.10');
    text('Sunwise supports the installer. A qualified person must verify the final design.', 42, 278, 10, '0.45 0.32 0.10');
    text('Not for installation without professional review.', 42, 52, 9, '0.45 0.32 0.10');

    const stream = lines.join('\n');
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    ];
    const encoder = new TextEncoder();
    const chunks = [encoder.encode('%PDF-1.4\n')];
    const offsets = [0];
    let length = chunks[0].length;
    for (let index = 0; index < objects.length; index++) {
      offsets.push(length);
      const bytes = encoder.encode(`${index + 1} 0 obj\n${objects[index]}\nendobj\n`);
      chunks.push(bytes);
      length += bytes.length;
    }
    const xrefOffset = length;
    const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(encoder.encode(xref));
    const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    let position = 0;
    for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.length; }
    return bytes;
  }

  return { createSampleProject, createSampleQuotePdf };
});
