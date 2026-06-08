const {
  latLngToCell,
  cellToBoundary,
  cellToChildren,
  cellToParent,
  cellToLatLng,
  gridDisk,
} = window.h3;

const STORAGE_KEY = 'fcc-h3-field-tracker-v1';
const FCC_START_HOUR = 6;
const FCC_END_HOUR = 22;

const state = {
  current: null,
  watchId: null,
  map: null,
  layers: {
    currentH8: null,
    currentH9: null,
    targetChildren: L.layerGroup(),
    targetOutline: null,
    currentMarker: null,
    accuracyCircle: null,
  },
  data: loadData(),
  selectedH8: null,
  deferredInstallPrompt: null,
};

const $ = (id) => document.getElementById(id);

const els = {
  installButton: $('installButton'),
  startButton: $('startButton'),
  gpsStatus: $('gpsStatus'),
  latValue: $('latValue'),
  lngValue: $('lngValue'),
  accuracyValue: $('accuracyValue'),
  timeWindowValue: $('timeWindowValue'),
  h8Value: $('h8Value'),
  h9Value: $('h9Value'),
  copyH8Button: $('copyH8Button'),
  copyH9Button: $('copyH9Button'),
  warnings: $('warnings'),
  dlFailed: $('dlFailed'),
  ulFailed: $('ulFailed'),
  logButton: $('logButton'),
  pinCurrentButton: $('pinCurrentButton'),
  pinRingButton: $('pinRingButton'),
  targetSelect: $('targetSelect'),
  summaryCards: $('summaryCards'),
  childTableWrap: $('childTableWrap'),
  exportJsonButton: $('exportJsonButton'),
  exportCsvButton: $('exportCsvButton'),
  importJsonInput: $('importJsonInput'),
  clearButton: $('clearButton'),
};

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, logs: [], pinnedH8: [] };
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      pinnedH8: Array.isArray(parsed.pinnedH8) ? parsed.pinnedH8 : [],
    };
  } catch {
    return { version: 1, logs: [], pinnedH8: [] };
  }
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function formatCoord(n) {
  return Number.isFinite(n) ? n.toFixed(7) : '—';
}

function formatAccuracy(n) {
  return Number.isFinite(n) ? `${Math.round(n)} m` : '—';
}

function isInFccWindow(date = new Date()) {
  const hour = date.getHours() + date.getMinutes() / 60;
  return hour >= FCC_START_HOUR && hour < FCC_END_HOUR;
}

function localTimeOfDay(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function localDateTime(timestamp) {
  return new Date(timestamp).toLocaleString([], {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function boundaryLatLngs(cell) {
  return cellToBoundary(cell).map(([lat, lng]) => [lat, lng]);
}

function layerForCell(cell, options = {}) {
  return L.polygon(boundaryLatLngs(cell), {
    weight: options.weight ?? 2,
    opacity: options.opacity ?? 0.95,
    fillOpacity: options.fillOpacity ?? 0.08,
    dashArray: options.dashArray,
  }).bindTooltip(cell, { sticky: true });
}

function initMap() {
  state.map = L.map('map', { zoomControl: true });
  state.map.setView([26.7153, -80.0534], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(state.map);
  state.layers.targetChildren.addTo(state.map);
}

function setGpsStatus(text, cls) {
  els.gpsStatus.textContent = text;
  els.gpsStatus.className = `status ${cls}`;
}

function updateLocation(position) {
  const { latitude, longitude, accuracy } = position.coords;
  const timestamp = position.timestamp || Date.now();
  const h8 = latLngToCell(latitude, longitude, 8);
  const h9 = latLngToCell(latitude, longitude, 9);
  const parent8 = cellToParent(h9, 8);

  state.current = { latitude, longitude, accuracy, timestamp, h8, h9, parent8 };
  if (!state.selectedH8) state.selectedH8 = h8;

  els.latValue.textContent = formatCoord(latitude);
  els.lngValue.textContent = formatCoord(longitude);
  els.accuracyValue.textContent = formatAccuracy(accuracy);
  els.h8Value.textContent = h8;
  els.h9Value.textContent = h9;
  els.logButton.disabled = false;
  els.pinCurrentButton.disabled = false;
  els.pinRingButton.disabled = false;
  setGpsStatus('Live', 'live');

  updateTimeWindow();
  updateWarnings();
  updateMap();
  renderTargets();
}

function updateTimeWindow() {
  const ok = isInFccWindow();
  els.timeWindowValue.textContent = ok ? 'Valid now' : 'Outside 6am–10pm';
  els.timeWindowValue.style.color = ok ? 'var(--good)' : 'var(--warn)';
}

function updateWarnings() {
  if (!state.current) return;
  const warnings = [];
  if (!isInFccWindow()) warnings.push('Current local time is outside the FCC challenge-test window of 6:00 a.m. to 10:00 p.m.');
  if (state.current.accuracy > 35) warnings.push(`GPS accuracy is about ${Math.round(state.current.accuracy)} m. If you are close to a hex boundary, wait for a better fix or move farther inside the intended cell.`);
  if (state.current.h8 !== state.current.parent8) warnings.push('Unexpected H3 parent mismatch detected. Avoid logging until the location stabilizes.');
  if (warnings.length) {
    els.warnings.innerHTML = warnings.map(w => `<div>${escapeHtml(w)}</div>`).join('');
    els.warnings.classList.remove('hidden');
  } else {
    els.warnings.classList.add('hidden');
    els.warnings.innerHTML = '';
  }
}

function updateMap() {
  const c = state.current;
  if (!c || !state.map) return;

  const latLng = [c.latitude, c.longitude];
  if (!state.layers.currentMarker) {
    state.layers.currentMarker = L.marker(latLng).addTo(state.map);
  } else {
    state.layers.currentMarker.setLatLng(latLng);
  }

  if (!state.layers.accuracyCircle) {
    state.layers.accuracyCircle = L.circle(latLng, { radius: c.accuracy || 0, weight: 1, fillOpacity: 0.08 }).addTo(state.map);
  } else {
    state.layers.accuracyCircle.setLatLng(latLng).setRadius(c.accuracy || 0);
  }

  replaceLayer('currentH8', layerForCell(c.h8, { weight: 4, fillOpacity: 0.02 }));
  replaceLayer('currentH9', layerForCell(c.h9, { weight: 3, fillOpacity: 0.16, dashArray: '5,5' }));

  drawSelectedTarget();
  if (!state.map._hasCenteredOnce) {
    state.map.setView(latLng, 16);
    state.map._hasCenteredOnce = true;
  }
}

function replaceLayer(key, newLayer) {
  if (state.layers[key]) state.map.removeLayer(state.layers[key]);
  state.layers[key] = newLayer.addTo(state.map);
}

function pinH8(h8) {
  if (!h8) return;
  state.data.pinnedH8 = unique([...state.data.pinnedH8, h8]);
  state.selectedH8 = h8;
  saveData();
  renderTargets();
  drawSelectedTarget();
}

function pinRing(h8) {
  if (!h8) return;
  const ring = gridDisk(h8, 1);
  state.data.pinnedH8 = unique([...state.data.pinnedH8, ...ring]);
  state.selectedH8 = h8;
  saveData();
  renderTargets();
  drawSelectedTarget();
}

function logTest() {
  if (!state.current) return;
  const c = state.current;
  const log = {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    timestamp: Date.now(),
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy: c.accuracy,
    h8: c.h8,
    h9: c.h9,
    downloadFailed: els.dlFailed.checked,
    uploadFailed: els.ulFailed.checked,
    inFccTimeWindow: isInFccWindow(),
  };
  state.data.logs.push(log);
  state.data.pinnedH8 = unique([...state.data.pinnedH8, c.h8]);
  state.selectedH8 = c.h8;
  saveData();
  renderTargets();
  drawSelectedTarget();
  flashButton(els.logButton, 'Logged');
}

function allTrackedH8s() {
  return unique([
    ...state.data.pinnedH8,
    ...state.data.logs.map(l => l.h8),
    state.current?.h8,
  ]);
}

function logsForH8(h8) {
  return state.data.logs.filter(l => l.h8 === h8);
}

function summarizeH8(h8) {
  const logs = logsForH8(h8);
  const children = cellToChildren(h8, 9);
  const byH9 = new Map(children.map(c => [c, []]));
  for (const log of logs) {
    if (!byH9.has(log.h9)) byH9.set(log.h9, []);
    byH9.get(log.h9).push(log);
  }

  const childRows = [...byH9.entries()].map(([h9, cellLogs]) => {
    const dlFailed = cellLogs.filter(l => l.downloadFailed).length;
    const ulFailed = cellLogs.filter(l => l.uploadFailed).length;
    return {
      h9,
      logs: cellLogs,
      total: cellLogs.length,
      dlFailed,
      ulFailed,
      dlGeoCovered: cellLogs.length >= 2 && dlFailed >= 1,
      ulGeoCovered: cellLogs.length >= 2 && ulFailed >= 1,
      lastSeen: cellLogs.length ? Math.max(...cellLogs.map(l => l.timestamp)) : null,
    };
  }).sort((a, b) => {
    if (a.h9 === state.current?.h9) return -1;
    if (b.h9 === state.current?.h9) return 1;
    return b.total - a.total || a.h9.localeCompare(b.h9);
  });

  const dlNeg = logs.filter(l => l.downloadFailed);
  const ulNeg = logs.filter(l => l.uploadFailed);
  return {
    h8,
    logs,
    childRows,
    children,
    loggedChildCount: childRows.filter(r => r.total > 0).length,
    dlGeoCount: childRows.filter(r => r.dlGeoCovered).length,
    ulGeoCount: childRows.filter(r => r.ulGeoCovered).length,
    dlNegCount: dlNeg.length,
    ulNegCount: ulNeg.length,
    dlTemporalOk: hasTemporalDiversity(dlNeg),
    ulTemporalOk: hasTemporalDiversity(ulNeg),
  };
}

function hasTemporalDiversity(negativeLogs) {
  if (negativeLogs.length < 4) return false;
  const minutes = negativeLogs.map(l => {
    const d = new Date(l.timestamp);
    return d.getHours() * 60 + d.getMinutes();
  });
  for (let i = 0; i < minutes.length; i++) {
    for (let j = i + 1; j < minutes.length; j++) {
      const early = Math.min(minutes[i], minutes[j]);
      const late = Math.max(minutes[i], minutes[j]);
      if (late - early >= 240) {
        const earlyCount = minutes.filter(m => Math.abs(m - early) < 60).length;
        const lateCount = minutes.filter(m => Math.abs(m - late) < 60).length;
        if (earlyCount >= 2 && lateCount >= 2) return true;
      }
    }
  }

  // More conservative fallback: any split with two tests on each side and a >= 4h gap between groups.
  const sorted = [...minutes].sort((a, b) => a - b);
  for (let split = 2; split <= sorted.length - 2; split++) {
    if (sorted[split] - sorted[split - 1] >= 240) return true;
  }
  return false;
}

function renderTargets() {
  const tracked = allTrackedH8s();
  if (!state.selectedH8 && tracked.length) state.selectedH8 = tracked[0];
  if (state.selectedH8 && !tracked.includes(state.selectedH8)) state.selectedH8 = tracked[0] || null;

  els.targetSelect.innerHTML = tracked.length
    ? tracked.map(h8 => `<option value="${h8}" ${h8 === state.selectedH8 ? 'selected' : ''}>${h8}${h8 === state.current?.h8 ? ' (current)' : ''}</option>`).join('')
    : '<option value="">No tracked cells yet</option>';

  if (!state.selectedH8) {
    els.summaryCards.innerHTML = '<div class="card"><div class="label">No data</div><div class="note">Start tracking or pin your current res-8 cell.</div></div>';
    els.childTableWrap.innerHTML = '';
    return;
  }

  const summary = summarizeH8(state.selectedH8);
  renderSummaryCards(summary);
  renderChildTable(summary);
}

function renderSummaryCards(summary) {
  const dlClass = summary.dlGeoCount >= 4 && summary.dlNegCount >= 5 ? 'good' : 'warn';
  const ulClass = summary.ulGeoCount >= 4 && summary.ulNegCount >= 5 ? 'good' : 'warn';
  const timeClass = (summary.dlTemporalOk || summary.ulTemporalOk) ? 'good' : 'warn';
  els.summaryCards.innerHTML = `
    <div class="card ${dlClass}">
      <div class="label">Download geographic</div>
      <div class="big">${summary.dlGeoCount}/4</div>
      <div class="note">${summary.dlNegCount} failed download log${summary.dlNegCount === 1 ? '' : 's'} in this res-8</div>
    </div>
    <div class="card ${ulClass}">
      <div class="label">Upload geographic</div>
      <div class="big">${summary.ulGeoCount}/4</div>
      <div class="note">${summary.ulNegCount} failed upload log${summary.ulNegCount === 1 ? '' : 's'} in this res-8</div>
    </div>
    <div class="card ${timeClass}">
      <div class="label">Temporal spread estimate</div>
      <div class="big">${summary.dlTemporalOk || summary.ulTemporalOk ? 'OK' : 'Need 4h'}</div>
      <div class="note">DL: ${summary.dlTemporalOk ? 'OK' : 'not yet'} · UL: ${summary.ulTemporalOk ? 'OK' : 'not yet'}</div>
    </div>
  `;
}

function renderChildTable(summary) {
  const rows = summary.childRows.map(row => {
    const isCurrent = row.h9 === state.current?.h9;
    const dlBadge = row.dlGeoCovered ? '<span class="badge good">DL point covered</span>' : '<span class="badge warn">Need 2 logs + 1 DL fail</span>';
    const ulBadge = row.ulGeoCovered ? '<span class="badge good">UL point covered</span>' : '<span class="badge warn">Need 2 logs + 1 UL fail</span>';
    const recent = row.lastSeen ? localDateTime(row.lastSeen) : '—';
    const center = cellToLatLng(row.h9);
    return `
      <tr class="${isCurrent ? 'current' : ''}">
        <td><code>${row.h9}</code>${isCurrent ? '<div class="badge good">current</div>' : ''}</td>
        <td>${center[0].toFixed(6)}, ${center[1].toFixed(6)}</td>
        <td>${row.total}</td>
        <td>${row.dlFailed}</td>
        <td>${row.ulFailed}</td>
        <td>${dlBadge}<br>${ulBadge}</td>
        <td>${recent}</td>
      </tr>
    `;
  }).join('');

  els.childTableWrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Resolution-9 cell</th>
          <th>Center</th>
          <th>Total logs</th>
          <th>DL fail</th>
          <th>UL fail</th>
          <th>FCC planning status</th>
          <th>Last logged</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function drawSelectedTarget() {
  if (!state.map || !state.selectedH8) return;
  state.layers.targetChildren.clearLayers();
  if (state.layers.targetOutline) state.map.removeLayer(state.layers.targetOutline);

  const summary = summarizeH8(state.selectedH8);
  for (const row of summary.childRows) {
    const fillOpacity = row.total ? 0.20 : 0.04;
    const childLayer = layerForCell(row.h9, { weight: row.h9 === state.current?.h9 ? 4 : 1, fillOpacity });
    childLayer.bindTooltip(`${row.h9}<br>${row.total} log${row.total === 1 ? '' : 's'} · DL fail ${row.dlFailed} · UL fail ${row.ulFailed}`, { sticky: true });
    state.layers.targetChildren.addLayer(childLayer);
  }
  state.layers.targetOutline = layerForCell(state.selectedH8, { weight: 4, fillOpacity: 0.01 }).addTo(state.map);
}

function exportJson() {
  downloadFile(`fcc-h3-tracker-${dateStamp()}.json`, JSON.stringify(state.data, null, 2), 'application/json');
}

function exportCsv() {
  const headers = ['timestamp_iso','local_time','latitude','longitude','accuracy_m','h8','h9','download_failed','upload_failed','in_fcc_time_window'];
  const lines = [headers.join(',')];
  for (const l of state.data.logs) {
    lines.push([
      new Date(l.timestamp).toISOString(),
      JSON.stringify(localDateTime(l.timestamp)),
      l.latitude,
      l.longitude,
      l.accuracy,
      l.h8,
      l.h9,
      l.downloadFailed,
      l.uploadFailed,
      l.inFccTimeWindow,
    ].join(','));
  }
  downloadFile(`fcc-h3-tracker-${dateStamp()}.csv`, lines.join('\n'), 'text/csv');
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

async function importJson(file) {
  const text = await file.text();
  const imported = JSON.parse(text);
  if (!Array.isArray(imported.logs) || !Array.isArray(imported.pinnedH8)) throw new Error('Unrecognized tracker JSON');
  state.data = { version: 1, logs: imported.logs, pinnedH8: imported.pinnedH8 };
  saveData();
  renderTargets();
  drawSelectedTarget();
}

function clearLocalData() {
  if (!confirm('Clear all locally saved H3 logs and pinned cells?')) return;
  state.data = { version: 1, logs: [], pinnedH8: [] };
  state.selectedH8 = state.current?.h8 || null;
  saveData();
  renderTargets();
  drawSelectedTarget();
}

function startTracking() {
  if (!('geolocation' in navigator)) {
    setGpsStatus('Geolocation unavailable in this browser', 'error');
    return;
  }
  if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
  setGpsStatus('Requesting permission…', 'waiting');
  state.watchId = navigator.geolocation.watchPosition(
    updateLocation,
    (err) => setGpsStatus(err.message || 'Location error', 'error'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
  );
}

function flashButton(button, text) {
  const old = button.textContent;
  button.textContent = text;
  button.disabled = true;
  setTimeout(() => {
    button.textContent = old;
    button.disabled = !state.current;
  }, 900);
}

function copyText(text, button) {
  if (!text || text === '—') return;
  navigator.clipboard.writeText(text).then(() => flashButton(button, 'Copied'));
}

function escapeHtml(str) {
  return String(str).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
}

function wireEvents() {
  els.startButton.addEventListener('click', startTracking);
  els.logButton.addEventListener('click', logTest);
  els.pinCurrentButton.addEventListener('click', () => pinH8(state.current?.h8));
  els.pinRingButton.addEventListener('click', () => pinRing(state.current?.h8));
  els.copyH8Button.addEventListener('click', () => copyText(state.current?.h8, els.copyH8Button));
  els.copyH9Button.addEventListener('click', () => copyText(state.current?.h9, els.copyH9Button));
  els.targetSelect.addEventListener('change', (e) => {
    state.selectedH8 = e.target.value;
    renderTargets();
    drawSelectedTarget();
  });
  els.exportJsonButton.addEventListener('click', exportJson);
  els.exportCsvButton.addEventListener('click', exportCsv);
  els.importJsonInput.addEventListener('change', async (e) => {
    try {
      if (e.target.files?.[0]) await importJson(e.target.files[0]);
    } catch (err) {
      alert(err.message || 'Import failed');
    } finally {
      e.target.value = '';
    }
  });
  els.clearButton.addEventListener('click', clearLocalData);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    els.installButton.classList.remove('hidden');
  });
  els.installButton.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.installButton.classList.add('hidden');
  });
}

initMap();
wireEvents();
renderTargets();
updateTimeWindow();
setInterval(updateTimeWindow, 60_000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
