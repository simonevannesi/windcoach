(function () {
  'use strict';

  const DATA_URL = 'data/outlook.json';
  const tooltipEl = document.getElementById('tooltip');
  let cachedData = null;
  let tempMode = '2m'; // '2m' | '850'

  const REGIME_ICON = {
    high_pressure: '☀️',
    atlantic_wet: '🌧️',
    cold_ne: '💨',
    variable: '⛅',
  };

  function isMobile() {
    return window.innerWidth < 640;
  }

  function fmtAnom(val) {
    if (val === null || val === undefined) return '—';
    return `${val > 0 ? '+' : ''}${val.toFixed(1)}°`;
  }

  function anomClass(val) {
    if (val >= 0.8) return 'anom-pos';
    if (val <= -0.8) return 'anom-neg';
    return 'anom-neu';
  }

  function fmtDateShort(iso) {
    try {
      return new Date(iso).toLocaleString('it-IT', {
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

  function shortWind(w) {
    if (!w) return 'Brezza';
    if (w.startsWith('Brezza')) return 'Brezza';
    return w.split(' ')[0];
  }

  function shortDateLabel(label) {
    return label.split(' ')[0];
  }

  function badgeClass(label) {
    const l = (label || '').toLowerCase();
    if (l === 'alta' || l === 'alto' || l === 'concordi') return 'badge-alta';
    if (l === 'media' || l === 'discreto' || l === 'parziale') return 'badge-media';
    return 'badge-tendenza';
  }

  function showTooltip(evt, html) {
    if (isMobile()) return;
    tooltipEl.innerHTML = html;
    tooltipEl.hidden = false;
    const pad = 12;
    const rect = tooltipEl.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY - rect.height / 2;
    if (x + rect.width > window.innerWidth - 10) x = evt.clientX - rect.width - pad;
    if (y < 10) y = 10;
    if (y + rect.height > window.innerHeight - 10) y = window.innerHeight - rect.height - 10;
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip() {
    tooltipEl.hidden = true;
  }

  function renderHeader(data) {
    const m = data.meta;
    const prefix = m.is_live ? 'Live · ' : 'Agg. ';
    document.getElementById('meta-line').textContent = `${prefix}${fmtDateShort(m.generated_at_utc)}`;
    document.getElementById('members-badge').textContent = `${m.total_members_15d} membri`;
    const details = document.getElementById('tech-details');
    if (window.innerWidth >= 768) details.setAttribute('open', '');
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
      seg.textContent = isMobile() ? shortDateLabel(p.label) : `${p.label}`;
      seg.addEventListener('click', () => {
        const card = document.getElementById(`phase-card-${p.id}`);
        if (!card) return;
        document.querySelectorAll('.phase-card').forEach((c) => c.classList.remove('highlight'));
        card.classList.add('highlight');
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => card.classList.remove('highlight'), 1800);
      });
      bar.appendChild(seg);
    });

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
      const icon = REGIME_ICON[p.dominant_regime] || '⛅';
      const q850 = p.t850_avg != null ? `850hPa: ${p.t850_avg > 0 ? '+' : ''}${p.t850_avg}°` : '';
      const snowTxt = p.snow_level_m != null ? ` · Neve Apuane ~${p.snow_level_m}m` : '';

      card.innerHTML = `
        <div class="phase-top">
          <span class="phase-dates">${p.label}</span>
          <span class="badge ${badgeClass(p.confidence_label)}">${p.confidence_label}</span>
        </div>

        <div class="phase-hero">
          <span class="prob-num">${p.dominant_prob}%</span>
          <span class="prob-label">${icon} ${p.dominant_short}</span>
        </div>

        <div class="reg-bar">
          <span class="rb-high" style="width:${rp.high_pressure}%"></span>
          <span class="rb-wet" style="width:${rp.atlantic_wet}%"></span>
          <span class="rb-cold" style="width:${rp.cold_ne}%"></span>
          <span class="rb-var" style="width:${rp.variable}%"></span>
        </div>

        <div class="phase-metrics">
          <div class="m-cell">
            <div class="m-val">${p.tmin}–${p.tmax}°C</div>
            <div class="m-sub"><span class="${anomClass(p.anom_tmean)}">${fmtAnom(p.anom_tmean)}</span> media</div>
          </div>
          <div class="m-cell">
            <div class="m-val">💧 ${p.rain_prob_avg}%</div>
            <div class="m-sub">pioggia</div>
          </div>
          <div class="m-cell">
            <div class="m-val">💨 ${shortWind(p.wind_dominant)}</div>
            <div class="m-sub">${p.mslp_avg} hPa</div>
          </div>
        </div>

        <div class="phase-extra">
          <div>${p.summary}</div>
          ${q850 ? `<div style="margin-top:4px;font-family:'JetBrains Mono',monospace;font-size:11px;color:#475569">${q850}${snowTxt}</div>` : ''}
          <div class="phase-extra-meta">
            <span>${p.sea_hint}</span>
            <span>${p.source_scope}</span>
          </div>
        </div>
      `;

      card.addEventListener('click', () => card.classList.toggle('open'));
      grid.appendChild(card);
    });
  }

  /* =========================================================
     SVG CHART 1: TEMPERATURE 2m OR 850 hPa (~1500m)
     ========================================================= */
  function renderTempChart(data) {
    const container = document.getElementById('temp-chart');
    const titleEl = document.getElementById('temp-chart-title');
    const legendEl = document.getElementById('temp-legend');
    const daily = data.daily;
    const n = daily.length;
    const mob = isMobile();

    const W = mob ? 420 : 920;
    const H = mob ? 195 : 240;
    const fs = 11;
    const pad = { top: 18, right: 10, bottom: 26, left: 34 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const x = (i) => pad.left + (i / (n - 1)) * cw;
    const x15 = x(14.5).toFixed(1);
    const splitLine = `
      <line x1="${x15}" y1="${pad.top}" x2="${x15}" y2="${pad.top + ch}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 4"/>
      <text x="${Number(x15) - 5}" y="${pad.top + 10}" text-anchor="end" font-size="9.5" fill="#64748b" font-weight="600">← 4 modelli</text>
      <text x="${Number(x15) + 5}" y="${pad.top + 10}" text-anchor="start" font-size="9.5" fill="#64748b" font-weight="600">${tempMode === '850' ? 'GEFS →' : 'GEFS+SEAS5 →'}</text>
    `;

    const xStep = mob ? 6 : 3;
    let xTicks = '';
    for (let i = 0; i < n; i += xStep) {
      xTicks += `<text x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="${fs - 0.5}" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    }

    const colW = cw / (n - 1);
    let hoverRects = '';
    daily.forEach((d, i) => {
      hoverRects += `<rect class="hover-col" data-idx="${i}" x="${(x(i) - colW / 2).toFixed(1)}" y="${pad.top}" width="${colW.toFixed(1)}" height="${ch}" fill="transparent"/>`;
    });

    if (tempMode === '850') {
      titleEl.textContent = 'Quota 850 hPa (~1500m)';
      legendEl.innerHTML = `
        <span><i class="sw sw-t850"></i>T850 (banda 10–90%)</span>
        <span><i class="sw sw-zero"></i>0°C</span>
      `;

      const vals = [];
      daily.forEach((d) => {
        if (d.t850_p90 != null) vals.push(d.t850_p90);
        if (d.t850_p10 != null) vals.push(d.t850_p10);
      });
      vals.push(0);
      const minY = Math.floor(Math.min(...vals) - 2);
      const maxY = Math.ceil(Math.max(...vals) + 2);
      const y = (v) => pad.top + ((maxY - v) / (maxY - minY)) * ch;

      const stepY = maxY - minY > 18 ? 5 : 3;
      let yTicks = '';
      for (let t = Math.ceil(minY / stepY) * stepY; t <= maxY; t += stepY) {
        const yy = y(t).toFixed(1);
        yTicks += `<line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/>`;
        yTicks += `<text x="${pad.left - 6}" y="${Number(yy) + 4}" text-anchor="end" font-size="${fs}" fill="#64748b" font-family="JetBrains Mono, monospace">${t}°</text>`;
      }

      const y0 = y(0).toFixed(1);
      const zeroLine = `<line x1="${pad.left}" y1="${y0}" x2="${W - pad.right}" y2="${y0}" stroke="#0891b2" stroke-width="1.4" stroke-dasharray="4 3"/>`;

      let area = `M ${x(0).toFixed(1)} ${y(daily[0].t850_p90 ?? 0).toFixed(1)}`;
      for (let i = 1; i < n; i++) area += ` L ${x(i).toFixed(1)} ${y(daily[i].t850_p90 ?? 0).toFixed(1)}`;
      for (let i = n - 1; i >= 0; i--) area += ` L ${x(i).toFixed(1)} ${y(daily[i].t850_p10 ?? 0).toFixed(1)}`;
      area += ' Z';

      const line = daily
        .map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d.t850_p50 ?? 0).toFixed(1)}`)
        .join(' ');

      container.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
          ${yTicks}
          ${zeroLine}
          ${splitLine}
          <path d="${area}" fill="rgba(124, 58, 237, 0.16)"/>
          <path d="${line}" fill="none" stroke="#7c3aed" stroke-width="2.3" stroke-linejoin="round"/>
          ${xTicks}
          ${hoverRects}
        </svg>
      `;

      container.querySelectorAll('.hover-col').forEach((el) => {
        el.addEventListener('mousemove', (evt) => {
          const d = daily[Number(el.dataset.idx)];
          const snow = d.snow_level_m != null ? `<div class="tt-row"><span>Neve Apuane:</span><span>~${d.snow_level_m} m</span></div>` : '';
          showTooltip(evt, `
            <strong>${d.label} · 850 hPa</strong>
            <div class="tt-row"><span>T850 (p50):</span><span>${d.t850_p50 > 0 ? '+' : ''}${d.t850_p50}°C</span></div>
            <div class="tt-row"><span>Fascia 10–90%:</span><span>${d.t850_p10}° / ${d.t850_p90}°</span></div>
            ${snow}
          `);
        });
        el.addEventListener('mouseleave', hideTooltip);
      });
      return;
    }

    // Mode '2m'
    titleEl.textContent = 'Temperature 2m';
    legendEl.innerHTML = `
      <span><i class="sw sw-tmax"></i>Max</span>
      <span><i class="sw sw-tmin"></i>Min</span>
      <span><i class="sw sw-clim"></i>Media</span>
    `;

    const allTemps = [];
    daily.forEach((d) => allTemps.push(d.tmax_p90, d.tmin_p10, d.clim_tmax, d.clim_tmin));
    const minY = Math.floor(Math.min(...allTemps) - 2);
    const maxY = Math.ceil(Math.max(...allTemps) + 2);
    const y = (v) => pad.top + ((maxY - v) / (maxY - minY)) * ch;

    const areaPath = (u, l) => {
      let d = `M ${x(0).toFixed(1)} ${y(daily[0][u]).toFixed(1)}`;
      for (let i = 1; i < n; i++) d += ` L ${x(i).toFixed(1)} ${y(daily[i][u]).toFixed(1)}`;
      for (let i = n - 1; i >= 0; i--) d += ` L ${x(i).toFixed(1)} ${y(daily[i][l]).toFixed(1)}`;
      return d + ' Z';
    };

    const linePath = (k) =>
      daily.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d[k]).toFixed(1)}`).join(' ');

    const stepY = maxY - minY > 18 ? 5 : 4;
    let yTicks = '';
    for (let t = Math.ceil(minY / stepY) * stepY; t <= maxY; t += stepY) {
      const yy = y(t).toFixed(1);
      yTicks += `<line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/>`;
      yTicks += `<text x="${pad.left - 6}" y="${Number(yy) + 4}" text-anchor="end" font-size="${fs}" fill="#64748b" font-family="JetBrains Mono, monospace">${t}°</text>`;
    }

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${yTicks}
        ${splitLine}
        <path d="${areaPath('tmax_p90', 'tmax_p10')}" fill="rgba(220, 38, 38, 0.14)"/>
        <path d="${areaPath('tmin_p90', 'tmin_p10')}" fill="rgba(2, 132, 199, 0.14)"/>
        <path d="${linePath('clim_tmax')}" fill="none" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.75"/>
        <path d="${linePath('clim_tmin')}" fill="none" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.55"/>
        <path d="${linePath('tmax_p50')}" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="${linePath('tmin_p50')}" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linejoin="round"/>
        ${xTicks}
        ${hoverRects}
      </svg>
    `;

    container.querySelectorAll('.hover-col').forEach((el) => {
      el.addEventListener('mousemove', (evt) => {
        const d = daily[Number(el.dataset.idx)];
        showTooltip(evt, `
          <strong>${d.label}</strong>
          <div class="tt-row"><span>Max:</span><span>${d.tmax_p50}° (${d.tmax_p10}–${d.tmax_p90}°)</span></div>
          <div class="tt-row"><span>Min:</span><span>${d.tmin_p50}° (${d.tmin_p10}–${d.tmin_p90}°)</span></div>
          <div class="tt-row"><span>Scarto:</span><span>${fmtAnom(d.anom_tmean)}</span></div>
        `);
      });
      el.addEventListener('mouseleave', hideTooltip);
    });
  }

  /* =========================================================
     SVG CHART 2: RAIN % + MSLP
     ========================================================= */
  function renderRainChart(data) {
    const container = document.getElementById('rain-chart');
    const daily = data.daily;
    const n = daily.length;
    const mob = isMobile();

    const W = mob ? 420 : 920;
    const H = mob ? 175 : 210;
    const fs = 10.5;
    const pad = { top: 14, right: 38, bottom: 26, left: 34 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const mslps = daily.map((d) => d.mslp_p50);
    const minP = Math.min(1002, Math.floor(Math.min(...mslps) - 3));
    const maxP = Math.max(1028, Math.ceil(Math.max(...mslps) + 3));

    const stepX = cw / n;
    const xCenter = (i) => pad.left + stepX * (i + 0.5);
    const yRain = (pct) => pad.top + ((100 - pct) / 100) * ch;
    const yPres = (p) => pad.top + ((maxP - p) / (maxP - minP)) * ch;

    let grid = '';
    [0, 50, 100].forEach((pct) => {
      const yy = yRain(pct).toFixed(1);
      grid += `<line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="#e2e8f0" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 5}" y="${Number(yy) + 4}" text-anchor="end" font-size="${fs}" fill="#64748b" font-family="JetBrains Mono, monospace">${pct}%</text>`;
    });

    let rightAxis = '';
    [minP, 1015, maxP].forEach((p) => {
      const yy = yPres(p).toFixed(1);
      rightAxis += `<text x="${W - pad.right + 5}" y="${Number(yy) + 4}" text-anchor="start" font-size="${fs}" fill="#334155" font-family="JetBrains Mono, monospace">${Math.round(p)}</text>`;
    });

    const barW = Math.max(5, stepX * 0.65);
    let bars = '';
    daily.forEach((d, i) => {
      const bx = (xCenter(i) - barW / 2).toFixed(1);
      const h1 = ((d.rain_prob_1mm / 100) * ch).toFixed(1);
      const y1 = (pad.top + ch - h1).toFixed(1);
      const h10 = ((d.rain_prob_10mm / 100) * ch).toFixed(1);
      const y10 = (pad.top + ch - h10).toFixed(1);
      bars += `<rect x="${bx}" y="${y1}" width="${barW.toFixed(1)}" height="${h1}" rx="1.5" fill="#93c5fd"/>`;
      if (d.rain_prob_10mm > 0) {
        bars += `<rect x="${bx}" y="${y10}" width="${barW.toFixed(1)}" height="${h10}" rx="1.5" fill="#2563eb"/>`;
      }
    });

    const mslpPath = daily
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xCenter(i).toFixed(1)} ${yPres(d.mslp_p50).toFixed(1)}`)
      .join(' ');

    const x15 = (pad.left + stepX * 15).toFixed(1);
    const splitLine = `<line x1="${x15}" y1="${pad.top}" x2="${x15}" y2="${pad.top + ch}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 4"/>`;

    const xStep = mob ? 6 : 3;
    let xTicks = '';
    for (let i = 0; i < n; i += xStep) {
      xTicks += `<text x="${xCenter(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="${fs}" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    }

    let hoverRects = '';
    daily.forEach((d, i) => {
      hoverRects += `<rect class="hover-col" data-idx="${i}" x="${(pad.left + stepX * i).toFixed(1)}" y="${pad.top}" width="${stepX.toFixed(1)}" height="${ch}" fill="transparent"/>`;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${grid}
        ${rightAxis}
        ${bars}
        ${splitLine}
        <path d="${mslpPath}" fill="none" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>
        ${xTicks}
        ${hoverRects}
      </svg>
    `;

    container.querySelectorAll('.hover-col').forEach((el) => {
      el.addEventListener('mousemove', (evt) => {
        const d = daily[Number(el.dataset.idx)];
        showTooltip(evt, `
          <strong>${d.label}</strong>
          <div class="tt-row"><span>Pioggia ≥1mm:</span><span>${d.rain_prob_1mm}%</span></div>
          <div class="tt-row"><span>Forte ≥10mm:</span><span>${d.rain_prob_10mm}%</span></div>
          <div class="tt-row"><span>Pressione:</span><span>${d.mslp_p50} hPa</span></div>
        `);
      });
      el.addEventListener('mouseleave', hideTooltip);
    });
  }

  function renderTechnical(data) {
    const agr = data.model_agreement;
    const badge = document.getElementById('agreement-badge');
    badge.textContent = `Accordo: ${agr.label}`;
    badge.className = `badge ${badgeClass(agr.label)}`;

    const tbody = document.querySelector('#models-table tbody');
    tbody.innerHTML = '';
    data.model_comparison.forEach((m) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${m.short}</strong> <span style="color:#64748b;font-size:11px">(${m.members}m)</span></td>
        <td class="num">${m.tmin_15d}°/${m.tmax_15d}°</td>
        <td class="num">${m.prec_15d_sum} mm</td>
        <td class="num">${m.mslp_15d ?? '—'}</td>
      `;
      tbody.appendChild(tr);
    });

    // Settimane 3-4: GEFS vs ECMWF SEAS5
    const ext = data.extended_comparison;
    if (ext) {
      const eb = document.getElementById('ext-agreement-badge');
      eb.textContent = ext.agreement;
      eb.className = `badge ${badgeClass(ext.agreement)}`;
      const extBody = document.querySelector('#ext-models-table tbody');
      extBody.innerHTML = '';
      (ext.models || []).forEach((m) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>${m.name}</strong> <span style="color:#64748b;font-size:11px">(${m.members}m)</span></td>
          <td class="num">${m.tmin_16_30}°/${m.tmax_16_30}°</td>
          <td class="num"><span class="${anomClass(m.anom_16_30)}">${fmtAnom(m.anom_16_30)}</span></td>
          <td class="num">${m.rain_prob_16_30}%</td>
        `;
        extBody.appendChild(tr);
      });
    }

    const bias = data.meta?.gefs_bias_correction;
    const biasEl = document.getElementById('bias-hint');
    if (bias && biasEl) {
      biasEl.textContent = `Correzione costa GEFS (gg 16–30): Max ${bias.tmax >= 0 ? '+' : ''}${bias.tmax}° · Min ${bias.tmin >= 0 ? '+' : ''}${bias.tmin}°`;
    }

    const nao = data.nao;
    const naoWord = (v) => (v == null ? '—' : v >= 0.4 ? 'Chiusa' : v <= -0.4 ? 'Aperta' : 'Neutra');
    const fmtNao = (v) => (v == null ? '—' : `${naoWord(v)} (${v > 0 ? '+' : ''}${v.toFixed(1)})`);
    document.getElementById('nao-inline').textContent = `${fmtNao(nao.days_1_15)} → ${fmtNao(nao.days_16_30)}`;

    const container = document.getElementById('nao-chart');
    const daily = data.daily;
    const n = daily.length;
    const W = 400;
    const H = 105;
    const pad = { top: 10, right: 8, bottom: 20, left: 28 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const vals = daily.map((d) => d.nao ?? 0);
    const maxAbs = Math.max(1.8, ...vals.map((v) => Math.abs(v)));
    const y = (v) => pad.top + ((maxAbs - v) / (2 * maxAbs)) * ch;
    const y0 = y(0);
    const stepX = cw / n;
    const barW = Math.max(4, stepX * 0.68);

    let bars = '';
    daily.forEach((d, i) => {
      const v = d.nao ?? 0;
      const bx = (pad.left + stepX * i + (stepX - barW) / 2).toFixed(1);
      const yv = y(v);
      const top = Math.min(y0, yv).toFixed(1);
      const bh = Math.max(1.5, Math.abs(yv - y0)).toFixed(1);
      bars += `<rect x="${bx}" y="${top}" width="${barW.toFixed(1)}" height="${bh}" rx="1.5" fill="${v >= 0 ? '#f59e0b' : '#3b82f6'}"/>`;
    });

    let xTicks = '';
    [0, 14, n - 1].forEach((i) => {
      const cx = (pad.left + stepX * (i + 0.5)).toFixed(1);
      xTicks += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">${daily[i].label}</text>`;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <line x1="${pad.left}" y1="${y0.toFixed(1)}" x2="${W - pad.right}" y2="${y0.toFixed(1)}" stroke="#94a3b8" stroke-width="1"/>
        <text x="${pad.left - 4}" y="${pad.top + 7}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">+${maxAbs.toFixed(0)}</text>
        <text x="${pad.left - 4}" y="${y0 + 3}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">0</text>
        <text x="${pad.left - 4}" y="${pad.top + ch}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="JetBrains Mono, monospace">-${maxAbs.toFixed(0)}</text>
        ${bars}
        ${xTicks}
      </svg>
    `;
  }

  function renderAll(data) {
    renderTimeline(data);
    renderTempChart(data);
    renderRainChart(data);
  }

  function renderDashboard(data) {
    renderHeader(data);
    renderPhases(data);
    renderTechnical(data);
    renderAll(data);
  }

  function setupTempToggle() {
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if (mode === tempMode) return;
        tempMode = mode;
        document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
        if (cachedData) renderTempChart(cachedData);
      });
    });
  }

  function setupRefreshButton() {
    const btn = document.getElementById('refresh-btn');
    if (!btn || typeof window.fetchLiveOutlook !== 'function') return;
    btn.addEventListener('click', async () => {
      btn.classList.add('loading');
      const metaEl = document.getElementById('meta-line');
      const prevText = metaEl.textContent;
      metaEl.textContent = 'Scarico modelli live…';
      try {
        cachedData = await window.fetchLiveOutlook();
        renderDashboard(cachedData);
      } catch (err) {
        console.error(err);
        metaEl.textContent = prevText;
      } finally {
        btn.classList.remove('loading');
      }
    });
  }

  async function init() {
    setupTempToggle();
    setupRefreshButton();
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cachedData = await res.json();
      renderDashboard(cachedData);

      let resizeTimer;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (cachedData) renderAll(cachedData);
        }, 180);
      });
    } catch (err) {
      console.error(err);
      document.getElementById('meta-line').textContent = 'Errore caricamento dati';
    }
  }

  init();
})();
