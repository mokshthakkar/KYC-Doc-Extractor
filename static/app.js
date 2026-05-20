const FIELD_ORDER = {
  belgian_id:      ['surname','given_names','date_of_birth','place_of_birth','nationality','sex','date_of_issue','date_of_expiry','card_number','national_registry_number','chip_number'],
  drivers_license: ['surname','given_names','date_of_birth','place_of_birth','date_of_issue','date_of_expiry','license_number','issuing_authority','issuing_country','categories','address'],
  passport:        ['surname','given_names','date_of_birth','place_of_birth','nationality','sex','date_of_issue','date_of_expiry','passport_number','personal_number','issuing_country','issuing_authority'],
};

const dropzone    = document.getElementById('dropzone');
const fileInput   = document.getElementById('fileInput');
const previewArea = document.getElementById('previewArea');
const previewImg  = document.getElementById('previewImg');
const previewName = document.getElementById('previewName');
const clearBtn    = document.getElementById('clearBtn');
const extractBtn  = document.getElementById('extractBtn');
const btnLabel    = document.getElementById('btnLabel');
const btnSpinner  = document.getElementById('btnSpinner');

const emptyState    = document.getElementById('emptyState');
const resultsContent= document.getElementById('resultsContent');
const errorState    = document.getElementById('errorState');
const errorMsg      = document.getElementById('errorMsg');

const historySection  = document.getElementById('historySection');
const historyList     = document.getElementById('historyList');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

const MAX_HISTORY = 5;
let history = [];
let activeHistoryIndex = null;

const docTypeLabel  = document.getElementById('docTypeLabel');
const qualityBar    = document.getElementById('qualityBar');
const qualityScore  = document.getElementById('qualityScore');
const warningsBanner= document.getElementById('warningsBanner');
const fieldsGrid    = document.getElementById('fieldsGrid');
const mrzSection    = document.getElementById('mrzSection');
const mrzLines      = document.getElementById('mrzLines');
const rawJson       = document.getElementById('rawJson');
const copyBtn       = document.getElementById('copyBtn');
const metaRow       = document.getElementById('metaRow');

let selectedFile = null;
let lastResult   = null;

// ── Drag & Drop ──────────────────────────────────────────────────────────────

dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag-over'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  const f = e.dataTransfer.files[0];
  if (f) setFile(f);
});
dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { if (fileInput.files[0]) setFile(fileInput.files[0]); });

// ── File selection ────────────────────────────────────────────────────────────

function setFile(file) {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    showError('Unsupported file type. Please upload a JPEG, PNG, or WebP image.');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showError('File is too large. Maximum size is 10 MB.');
    return;
  }
  selectedFile = file;
  const url = URL.createObjectURL(file);
  previewImg.src = url;
  previewName.textContent = file.name;
  previewArea.classList.remove('hidden');
  dropzone.classList.add('hidden');
  extractBtn.disabled = false;
  resetResults();
}

clearBtn.addEventListener('click', () => {
  selectedFile = null;
  fileInput.value = '';
  previewArea.classList.add('hidden');
  dropzone.classList.remove('hidden');
  extractBtn.disabled = true;
  resetResults();
});

// ── Extract ───────────────────────────────────────────────────────────────────

extractBtn.addEventListener('click', async () => {
  if (!selectedFile) return;

  setLoading(true);
  resetResults();

  const formData = new FormData();
  formData.append('file', selectedFile);

  try {
    const resp = await fetch('/extract', { method: 'POST', body: formData });
    const data = await resp.json();

    if (!resp.ok) {
      showError(data.detail || `Server error ${resp.status}`);
      return;
    }

    lastResult = data;
    renderResults(data);
    saveToHistory(data);
  } catch (err) {
    showError(`Network error: ${err.message}`);
  } finally {
    setLoading(false);
  }
});

// ── Render results ────────────────────────────────────────────────────────────

function renderResults(data) {
  emptyState.classList.add('hidden');
  errorState.classList.add('hidden');
  resultsContent.classList.remove('hidden');

  // Document type badge
  const typeMap = {
    belgian_id:       'Belgian eID',
    drivers_license:  'Driver\'s License',
    passport:         'Passport',
    unknown:          'Unknown Document',
  };
  docTypeLabel.textContent = typeMap[data.document_type] ?? data.document_type;

  // Quality bar
  const q = data.overall_quality_score ?? 0;
  qualityBar.style.width = `${Math.round(q * 100)}%`;
  qualityBar.style.background = confColor(q);
  qualityScore.textContent = `${Math.round(q * 100)}%`;

  // Warnings — image quality + missing fields
  const allWarnings = [...(data.warnings ?? [])];

  const fields = data.fields ?? {};
  const expectedFields = FIELD_ORDER[data.document_type] ?? [];
  expectedFields.forEach(key => {
    const field = fields[key];
    if (!field || field.value === null || field.value === undefined) {
      allWarnings.push(`Missing field: ${humanLabel(key)}`);
    }
  });

  if (allWarnings.length) {
    warningsBanner.classList.remove('hidden');
    warningsBanner.innerHTML = '';
    allWarnings.forEach(w => {
      const li = document.createElement('div');
      li.textContent = '• ' + w;
      warningsBanner.appendChild(li);
    });
  } else {
    warningsBanner.classList.add('hidden');
  }

  // Fields
  fieldsGrid.innerHTML = '';
  const ordered = orderedFields(data.document_type, fields);

  ordered.forEach(([key, field]) => {
    fieldsGrid.appendChild(buildFieldCard(key, field));
  });

  // Remaining fields not in the ordered list
  Object.entries(fields).forEach(([key, field]) => {
    if (!ordered.find(([k]) => k === key)) {
      fieldsGrid.appendChild(buildFieldCard(key, field));
    }
  });

  // MRZ
  const mrz = data.mrz;
  const hasMrz = mrz && Object.values(mrz).some(l => l && l.value);
  if (hasMrz) {
    mrzSection.classList.remove('hidden');
    mrzLines.innerHTML = '';
    ['line_1', 'line_2', 'line_3'].forEach(k => {
      const line = mrz[k];
      if (!line || !line.value) return;
      const row = document.createElement('div');
      row.className = 'mrz-line';
      const pre = document.createElement('div');
      pre.className = 'mrz-text';
      pre.textContent = line.value;
      const badge = document.createElement('span');
      badge.className = 'conf-badge ' + confClass(line.confidence);
      badge.textContent = pct(line.confidence);
      row.appendChild(pre);
      row.appendChild(badge);
      mrzLines.appendChild(row);
    });
  } else {
    mrzSection.classList.add('hidden');
  }

  // Raw JSON
  rawJson.textContent = JSON.stringify(data, null, 2);

  // Meta
  const meta = data._meta ?? {};
  metaRow.innerHTML = `
    <span>Model: ${meta.model ?? 'gemini-2.5-flash'}</span>
    <span>In: ${meta.input_tokens ?? '—'} tokens</span>
    <span>Out: ${meta.output_tokens ?? '—'} tokens</span>
  `;
}

function buildFieldCard(key, field) {
  const conf = field?.confidence ?? 0;
  const val  = field?.value;
  const cls  = val == null ? 'conf-null' : confClass(conf);

  const card = document.createElement('div');
  card.className = `field-card ${cls}`;

  const label = document.createElement('div');
  label.className = 'field-label';
  label.textContent = humanLabel(key);

  const value = document.createElement('div');
  value.className = val == null ? 'field-value null-val' : 'field-value';
  value.textContent = val ?? 'Not found';

  const badge = document.createElement('span');
  badge.className = `conf-badge`;
  badge.textContent = val == null ? 'N/A' : pct(conf);

  card.appendChild(label);
  card.appendChild(value);
  card.appendChild(badge);
  return card;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function confClass(c) {
  if (c >= 0.8) return 'conf-high';
  if (c >= 0.5) return 'conf-mid';
  return 'conf-low';
}
function confColor(c) {
  if (c >= 0.8) return '#22c55e';
  if (c >= 0.5) return '#eab308';
  return '#ef4444';
}
function pct(c) { return `${Math.round((c ?? 0) * 100)}%`; }

function humanLabel(key) {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function orderedFields(docType, fields) {
  const order = FIELD_ORDER[docType] ?? [];
  const result = [];
  order.forEach(k => {
    if (k in fields) result.push([k, fields[k]]);
  });
  return result;
}

// ── UI State ─────────────────────────────────────────────────────────────────

function setLoading(on) {
  extractBtn.disabled = on;
  btnLabel.textContent = on ? 'Extracting…' : 'Extract Fields';
  btnSpinner.classList.toggle('hidden', !on);
}

function resetResults() {
  emptyState.classList.remove('hidden');
  resultsContent.classList.add('hidden');
  errorState.classList.add('hidden');
}

function showError(msg) {
  emptyState.classList.add('hidden');
  resultsContent.classList.add('hidden');
  errorState.classList.remove('hidden');
  errorMsg.textContent = msg;
}

function resetUI() {
  resetResults();
}

// ── Copy JSON ─────────────────────────────────────────────────────────────────

copyBtn.addEventListener('click', async () => {
  if (!lastResult) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastResult, null, 2));
    copyBtn.textContent = '✓ Copied!';
    setTimeout(() => {
      copyBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="5" y="5" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.4"/>
        <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
      </svg> Copy JSON`;
    }, 2000);
  } catch {}
});

// ── History ───────────────────────────────────────────────────────────────────

function saveToHistory(data) {
  const entry = {
    data,
    filename: data._meta?.filename ?? 'document',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    docType: data.document_type,
    quality: data.overall_quality_score ?? 0,
  };
  history.unshift(entry);
  if (history.length > MAX_HISTORY) history.pop();
  activeHistoryIndex = 0;
  renderHistory();
}

function renderHistory() {
  if (!history.length) {
    historySection.classList.add('hidden');
    return;
  }
  historySection.classList.remove('hidden');
  historyList.innerHTML = '';

  const typeMap = {
    belgian_id:      'Belgian eID',
    drivers_license: 'Driver\'s License',
    passport:        'Passport',
    unknown:         'Unknown',
  };

  history.forEach((entry, i) => {
    const card = document.createElement('div');
    card.className = 'history-card' + (i === activeHistoryIndex ? ' active' : '');

    card.innerHTML = `
      <div class="history-doc-type">${typeMap[entry.docType] ?? entry.docType}</div>
      <div class="history-filename">${entry.filename}</div>
      <div class="history-meta">
        <span>${entry.timestamp}</span>
        <span class="history-quality" style="color:${confColor(entry.quality)}">${Math.round(entry.quality * 100)}% quality</span>
      </div>
    `;

    card.addEventListener('click', () => {
      activeHistoryIndex = i;
      lastResult = entry.data;
      renderResults(entry.data);
      renderHistory();
    });

    historyList.appendChild(card);
  });
}

clearHistoryBtn.addEventListener('click', () => {
  history = [];
  activeHistoryIndex = null;
  historySection.classList.add('hidden');
});
