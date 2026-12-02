(function () {
  'use strict';

  const DATA_URL = 'data/outlook.json';
  const tooltipEl = document.getElementById('tooltip');

  function fmtAnom(val) {
    if (val === null || val === undefined) return '—';
    const sign = val > 0 ? '+' : '';
    return `${sign}${val.toFixed(1)}°C`;
  }

  function anomClass(val) {
    if (val >= 0.8) return 'anom-pos';
    if (val <= -0.8) return 'anom-neg';
    return 'anom-neu';
  }

  function fmtDateUtcToRome(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleString('it-IT', {
        timeZone: 'Europe/Rome',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }

  function badgeClass(label) {
    const l = (label || '').toLowerCase();
    if (l === 'alta' || l === 'alto') return 'badge-alta';
    if (l === 'media' || l === 'discreto') return 'badge-media';
    return 'badge-tendenza';
  }

  function showTooltip(evt, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.hidden = false;
    const pad = 14;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = tooltipEl.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY - rect.height / 2;
    if (x + rect.width > vw - 10) x = evt.clientX - rect.width - pad;
    if (y < 10) y = 10;
    if (y + rect.height > vh - 10) y = vh - rect.height - 10;
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip() {
    tooltipEl.hidden = true;
  }

  function renderHeader(data) {
    const meta = data.meta;
    const pills = document.getElementById('meta-pills');
    pills.innerHTML = `
      <span class="meta-pill">Aggiornato: <strong>${fmtDateUtcToRome(meta.generated_at_utc)}</strong></span>
      <span class="meta-pill"><strong>${meta.total_members_15d}</strong> membri · <strong>${meta.models_active.length}</strong> modelli</span>
      <span class="meta-pill">Auto-update: <strong>Lun 07:00</strong></span>
    `;
    document.getElementById('coord-label').textContent =
      `${meta.latitude.toFixed(2)}°N · ${meta.longitude.toFixed(2)}°E · Climatologia ${meta.climatology_period}`;
    document.getElementById('executive-summary').textContent = data.executive_summary;
  }

  function renderTimeline(data) {
    const bar = document.getElementById('timeline-bar');
    const totalDays = data.daily.length;
    bar.innerHTML = '';

    data.phases.forEach((p) => {
      const seg = document.createElement('div');
      seg.className = `tl-seg regime-${p.dominant_regime}`;
      seg.style.width = `${(p.days_count / totalDays) * 100}%`;
      seg.setAttribute('role', 'listitem');
      seg.title = `${p.label}: ${p.dominant_prob}% ${p.dominant_short}`;
      seg.innerHTML = `<span>${p.label}</span> <span class="mono" style="opacity:.8">${p.dominant_prob}%</span>`;
      seg.addEventListener('click', () => {
        const card = document.getElementById(`phase-card-${p.id}`);
        if (!card) return;
        document.querySelectorAll('.phase-card').forEach((c) => c.classList.remove('highlight'));
        card.classList.add('highlight');
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        setTimeout(() => card.classList.remove('highlight'), 2200);
      });
      bar.appendChild(seg);
    });

    // Linea divisoria giorno 15
    const line = document.createElement('div');
    line.className = 'tl-day15-line';
    line.style.left = `${(15 / totalDays) * 100}%`;
    bar.appendChild(line);
  }

  function renderPhases(data) {
    const grid = document.getElementById('phases-grid');
    grid.innerHTML = '';

    data.phases.forEach((p) => {
      const card = document.createElement('article');
      card.className = `phase-card regime-${p.dominant_regime}`;
      card.id = `phase-card-${p.id}`;

      const rp = p.regime_probs;
      const secHtml = p.secondary_label
        ? `<div class="prob-sec">Alternativa: ${p.secondary_prob}% ${p.secondary_label}</div>`
        : `<div class="prob-sec">Segnale prevalente netto</div>`;

      card.innerHTML = `
        <div class="phase-top">
          <div>
            <span class="phase-dates">${p.label}</span>
            <span class="phase-days">(${p.days_count}gg)</span>
          </div>
          <span class="badge ${badgeClass(p.confidence_label)}">${p.confidence_label}</span>
        </div>

        <div class="phase-hero">
          <div class="phase-main-prob">
            <span class="prob-num">${p.dominant_prob}%</span>
            <span class="prob-label">${p.dominant_short}</span>
          </div>
          ${secHtml}
        </div>

        <div class="reg-bar" title="Alta Pressione ${rp.high_pressure}% · Atlantico ${rp.atlantic_wet}% · Grecale/Fresco ${rp.cold_ne}% · Variabile ${rp.variable}%">
          <span class="rb-high" style="width:${rp.high_pressure}%"></span>
          <span class="rb-wet" style="width:${rp.atlantic_wet}%"></span>
          <span class="rb-cold" style="width:${rp.cold_ne}%"></span>
          <span class="rb-var" style="width:${rp.variable}%"></span>
        </div>

        <div class="phase-kpis">
          <div class="kpi-box">
            <div class="kpi-label">Temp (Min–Max)</div>
            <div class="kpi-val">${p.tmin}–${p.tmax}°C</div>
            <div class="kpi-sub"><span class="${anomClass(p.anom_tmean)}">${fmtAnom(p.anom_tmean)}</span> vs media</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">Pioggia</div>
            <div class="kpi-val">${p.rain_prob_avg}%</div>
            <div class="kpi-sub">~${p.wet_days_expected} gg piovosi</div>
          </div>
        </div>

        <div class="phase-coast">
          <strong>${p.wind_dominant}</strong> · ${p.sea_hint}
        </div>

        <p class="phase-note">${p.summary}</p>

        <div class="phase-foot">
          <span>MSLP ${p.mslp_avg} hPa</span>
          <span>${p.source_scope}</span>
        </div>
      `;
      grid.appendChild(card);
    });
  }

  /* =========================================================
     SVG CHART 1: TEMPERATURE PLUME (Tmax/Tmin 10-90% + Clim)
     ========================================================= */
  function renderTempChart(data) {
    const container = document.getElementById('temp-chart');
    const daily = data.daily;
    const n = daily.length;

    const W = 960;
    const H = 260;
    const pad = { top: 20, right: 20, bottom: 34, left: 44 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const allTemps = [];
    daily.forEach((d) => {
      allTemps.push(d.tmax_p90, d.tmin_p10, d.clim_tmax, d.clim_tmin);
    });
    const minY = Math.floor(Math.min(...allTemps) - 2);
    const maxY = Math.ceil(Math.max(...allTemps) + 2);

    const x = (i) => pad.left + (i / (n - 1)) * cw;
    const y = (v) => pad.top + ((maxY - v) / (maxY - minY)) * ch;

    const areaPath = (upperKey, lowerKey) => {
      let d = `M ${x(0).toFixed(1)} ${y(daily[0][upperKey]).toFixed(1)}`;
      for (let i = 1; i < n; i++) d += ` L ${x(i).toFixed(1)} ${y(daily[i][upperKey]).toFixed(1)}`;
      for (let i = n - 1; i >= 0; i--) d += ` L ${x(i).toFixed(1)} ${y(daily[i][lowerKey]).toFixed(1)}`;
      return d + ' Z';
    };

    const linePath = (key) =>
      daily.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d[key]).toFixed(1)}`).join(' ');

    // Griglia Y (ogni 4 o 5 gradi)
    const stepY = maxY - minY > 22 ? 5 : 4;
    let yTicks = '';
    for (let t = Math.ceil(minY / stepY) * stepY; t <= maxY; t += stepY) {
      const yy = y(t).toFixed(1);
      yTicks += `<line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/>`;
      yTicks += `<text x="${pad.left - 8}" y="${Number(yy) + 4}" text-anchor="end" font-size="11" fill="#64748b" font-family="JetBrains Mono, monospace">${t}°</text>`;
    }

    // Sfondi fasi alternate
    let phaseBg = '';
    data.phases.forEach((p, idx) => {
      if (idx % 2 === 1) {
        const x1 = x(p.start_index);
        const x2 = x(p.end_index);
        phaseBg += `<rect x="${x1.toFixed(1)}" y="${pad.top}" width="${Math.max(2, x2 - x1).toFixed(1)}" height="${ch}" fill="#f8fafc"/>`;
      }
    });

    // Linea giorno 15
    const x15 = x(14.5).toFixed(1);
    const splitLine = `
      <line x1="${x15}" y1="${pad.top}" x2="${x15}" y2="${pad.top + ch}" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 4"/>
      <text x="${Number(x15) - 6}" y="${pad.top + 12}" text-anchor="end" font-size="10" fill="#64748b" font-weight="600">← Multi-Modello</text>
      <text x="${Number(x15) + 6}" y="${pad.top + 12}" text-anchor="start" font-size="10" fill="#64748b" font-weight="600">GEFS 31m →</text>
    `;

    // Etichette asse X ogni 3 giorni
    let xTicks = '';
    for (let i = 0; i < n; i += 3) {
      xTicks += `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    }

    // Colonne invisibili per hover tooltip
    const colW = cw / (n - 1);
    let hoverRects = '';
    daily.forEach((d, i) => {
      hoverRects += `<rect class="hover-col" data-idx="${i}" x="${(x(i) - colW / 2).toFixed(1)}" y="${pad.top}" width="${colW.toFixed(1)}" height="${ch}" fill="transparent" style="cursor:crosshair"/>`;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${phaseBg}
        ${yTicks}
        ${splitLine}
        <path d="${areaPath('tmax_p90', 'tmax_p10')}" fill="rgba(220, 38, 38, 0.14)"/>
        <path d="${areaPath('tmin_p90', 'tmin_p10')}" fill="rgba(2, 132, 199, 0.14)"/>
        <path d="${linePath('clim_tmax')}" fill="none" stroke="#64748b" stroke-width="1.3" stroke-dasharray="4 4" opacity="0.8"/>
        <path d="${linePath('clim_tmin')}" fill="none" stroke="#64748b" stroke-width="1.3" stroke-dasharray="4 4" opacity="0.65"/>
        <path d="${linePath('tmax_p50')}" fill="none" stroke="#dc2626" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="${linePath('tmin_p50')}" fill="none" stroke="#0284c7" stroke-width="2.4" stroke-linejoin="round"/>
        ${xTicks}
        ${hoverRects}
      </svg>
    `;

    container.querySelectorAll('.hover-col').forEach((el) => {
      el.addEventListener('mousemove', (evt) => {
        const d = daily[Number(el.dataset.idx)];
        showTooltip(evt, `
          <strong>${d.label} (Giorno ${d.day_index})</strong>
          <div class="tt-row"><span>T Max (p50):</span><span>${d.tmax_p50}°C (${d.tmax_p10}–${d.tmax_p90}°)</span></div>
          <div class="tt-row"><span>T Min (p50):</span><span>${d.tmin_p50}°C (${d.tmin_p10}–${d.tmin_p90}°)</span></div>
          <div class="tt-row"><span>Media 91–20:</span><span>${d.clim_tmin}° / ${d.clim_tmax}°C</span></div>
          <div class="tt-row"><span>Scarto:</span><span>${fmtAnom(d.anom_tmean)}</span></div>
          <div class="tt-row"><span>Membri:</span><span>${d.members_count} (${d.models_count} mod.)</span></div>
        `);
      });
      el.addEventListener('mouseleave', hideTooltip);
    });
  }

  /* =========================================================
     SVG CHART 2: RAIN PROBABILITY BARS + MSLP LINE
     ========================================================= */
  function renderRainChart(data) {
    const container = document.getElementById('rain-chart');
    const daily = data.daily;
    const n = daily.length;

    const W = 960;
    const H = 225;
    const pad = { top: 20, right: 48, bottom: 34, left: 44 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const mslps = daily.map((d) => d.mslp_p50);
    const minP = Math.min(1002, Math.floor(Math.min(...mslps) - 3));
    const maxP = Math.max(1028, Math.ceil(Math.max(...mslps) + 3));

    const stepX = cw / n;
    const xCenter = (i) => pad.left + stepX * (i + 0.5);
    const yRain = (pct) => pad.top + ((100 - pct) / 100) * ch;
    const yPres = (p) => pad.top + ((maxP - p) / (maxP - minP)) * ch;

    // Griglia sinistra (0%, 25%, 50%, 75%, 100%)
    let grid = '';
    [0, 25, 50, 75, 100].forEach((pct) => {
      const yy = yRain(pct).toFixed(1);
      grid += `<line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 8}" y="${Number(yy) + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${pct}%</text>`;
    });

    // Asse destro MSLP
    const pTicks = [minP, 1015, maxP];
    let rightAxis = '';
    pTicks.forEach((p) => {
      const yy = yPres(p).toFixed(1);
      rightAxis += `<text x="${W - pad.right + 7}" y="${Number(yy) + 4}" text-anchor="start" font-size="10.5" fill="#334155" font-family="JetBrains Mono, monospace">${Math.round(p)}</text>`;
    });
    // Linea riferimento 1015 hPa
    const y1015 = yPres(1015).toFixed(1);
    rightAxis += `<line x1="${pad.left}" y1="${y1015}" x2="${W - pad.right}" y2="${y1015}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3"/>`;

    // Barre pioggia
    const barW = Math.max(8, stepX * 0.64);
    let bars = '';
    daily.forEach((d, i) => {
      const bx = (xCenter(i) - barW / 2).toFixed(1);
      const h1 = ((d.rain_prob_1mm / 100) * ch).toFixed(1);
      const y1 = (pad.top + ch - h1).toFixed(1);
      const h10 = ((d.rain_prob_10mm / 100) * ch).toFixed(1);
      const y10 = (pad.top + ch - h10).toFixed(1);
      bars += `<rect x="${bx}" y="${y1}" width="${barW.toFixed(1)}" height="${h1}" rx="2" fill="#93c5fd"/>`;
      if (d.rain_prob_10mm > 0) {
        bars += `<rect x="${bx}" y="${y10}" width="${barW.toFixed(1)}" height="${h10}" rx="2" fill="#2563eb"/>`;
      }
    });

    // Linea MSLP
    const mslpPath = daily
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xCenter(i).toFixed(1)} ${yPres(d.mslp_p50).toFixed(1)}`)
      .join(' ');

    // Linea giorno 15
    const x15 = (pad.left + stepX * 15).toFixed(1);
    const splitLine = `<line x1="${x15}" y1="${pad.top}" x2="${x15}" y2="${pad.top + ch}" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 4"/>`;

    // X ticks
    let xTicks = '';
    for (let i = 0; i < n; i += 3) {
      xTicks += `<text x="${xCenter(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    }

    let hoverRects = '';
    daily.forEach((d, i) => {
      hoverRects += `<rect class="hover-col" data-idx="${i}" x="${(pad.left + stepX * i).toFixed(1)}" y="${pad.top}" width="${stepX.toFixed(1)}" height="${ch}" fill="transparent" style="cursor:crosshair"/>`;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${grid}
        ${rightAxis}
        ${bars}
        ${splitLine}
        <path d="${mslpPath}" fill="none" stroke="#0f172a" stroke-width="2.2" stroke-linejoin="round"/>
        ${xTicks}
        ${hoverRects}
      </svg>
    `;

    container.querySelectorAll('.hover-col').forEach((el) => {
      el.addEventListener('mousemove', (evt) => {
        const d = daily[Number(el.dataset.idx)];
        showTooltip(evt, `
          <strong>${d.label} (Giorno ${d.day_index})</strong>
          <div class="tt-row"><span>Pioggia ≥1mm:</span><span>${d.rain_prob_1mm}%</span></div>
          <div class="tt-row"><span>Intensa ≥10mm:</span><span>${d.rain_prob_10mm}%</span></div>
          <div class="tt-row"><span>Pressione:</span><span>${d.mslp_p50} hPa</span></div>
          <div class="tt-row"><span>Vento dom.:</span><span>${d.wind_sector}</span></div>
        `);
      });
      el.addEventListener('mouseleave', hideTooltip);
    });
  }

  /* =========================================================
     TECHNICAL PANEL: MODELS TABLE + NAO MINI CHART
     ========================================================= */
  function renderModelsTable(data) {
    const agr = data.model_agreement;
    const badge = document.getElementById('agreement-badge');
    badge.textContent = `Accordo: ${agr.label}`;
    badge.className = `badge ${badgeClass(agr.label)}`;
    document.getElementById('agreement-note').textContent = agr.note;

    const tbody = document.querySelector('#models-table tbody');
    tbody.innerHTML = '';
    data.model_comparison.forEach((m) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${m.name}</strong></td>
        <td class="num">${m.members}</td>
        <td class="num">${m.tmin_15d}° / ${m.tmax_15d}°</td>
        <td class="num">${m.prec_15d_sum} mm</td>
        <td class="num">${m.mslp_15d ? m.mslp_15d + ' hPa' : '—'}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderNao(data) {
    const nao = data.nao;
    const stats = document.getElementById('nao-stats');
    const fmtNao = (v) => (v === null || v === undefined ? '—' : (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2)));
    const naoColor = (v) => (v === null ? '' : v >= 0.4 ? 'anom-pos' : v <= -0.4 ? 'anom-neg' : 'anom-neu');

    stats.innerHTML = `
      <div class="nao-box">
        <div class="kpi-label">Giorni 1–15</div>
        <div class="kpi-val ${naoColor(nao.days_1_15)}">${fmtNao(nao.days_1_15)}</div>
        <div class="kpi-sub">${nao.note_1_15.split('→')[0]}</div>
      </div>
      <div class="nao-box">
        <div class="kpi-label">Giorni 16–30</div>
        <div class="kpi-val ${naoColor(nao.days_16_30)}">${fmtNao(nao.days_16_30)}</div>
        <div class="kpi-sub">${nao.note_16_30.split('→')[0]}</div>
      </div>
    `;

    const container = document.getElementById('nao-chart');
    const daily = data.daily;
    const n = daily.length;
    const W = 460;
    const H = 120;
    const pad = { top: 12, right: 12, bottom: 22, left: 32 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const vals = daily.map((d) => d.nao ?? 0);
    const maxAbs = Math.max(1.8, ...vals.map((v) => Math.abs(v)));
    const y = (v) => pad.top + ((maxAbs - v) / (2 * maxAbs)) * ch;
    const y0 = y(0);
    const stepX = cw / n;
    const barW = Math.max(5, stepX * 0.68);

    let bars = '';
    daily.forEach((d, i) => {
      const v = d.nao ?? 0;
      const bx = (pad.left + stepX * i + (stepX - barW) / 2).toFixed(1);
      const yv = y(v);
      const top = Math.min(y0, yv).toFixed(1);
      const bh = Math.max(1.5, Math.abs(yv - y0)).toFixed(1);
      const col = v >= 0 ? '#f59e0b' : '#3b82f6';
      bars += `<rect x="${bx}" y="${top}" width="${barW.toFixed(1)}" height="${bh}" rx="1.5" fill="${col}"/>`;
    });

    let xTicks = '';
    [0, 9, 19, n - 1].forEach((i) => {
      const cx = (pad.left + stepX * (i + 0.5)).toFixed(1);
      xTicks += `<text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <line x1="${pad.left}" y1="${y0.toFixed(1)}" x2="${W - pad.right}" y2="${y0.toFixed(1)}" stroke="#94a3b8" stroke-width="1"/>
        <text x="${pad.left - 5}" y="${pad.top + 8}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">+${maxAbs.toFixed(1)}</text>
        <text x="${pad.left - 5}" y="${y0 + 3}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">0</text>
        <text x="${pad.left - 5}" y="${pad.top + ch}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">-${maxAbs.toFixed(1)}</text>
        ${bars}
        ${xTicks}
      </svg>
    `;
  }

  async function init() {
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderHeader(data);
      renderTimeline(data);
      renderPhases(data);
      renderTempChart(data);
      renderRainChart(data);
      renderModelsTable(data);
      renderNao(data);
    } catch (err) {
      console.error(err);
      document.getElementById('executive-summary').textContent =
        'Impossibile caricare data/outlook.json. Esegui scripts/fetch_outlook.py o verifica la pubblicazione su GitHub Pages.';
    }
  }

  init();
})();
