/**
 * Motore ensemble live nel browser (Open-Meteo CORS) per il pulsante Aggiorna.
 * Scarica in parallelo ECMWF IFS (51m), ECMWF AIFS (51m), NOAA GEFS (31m, 35gg),
 * GEM (21m), ECMWF SEAS5 (51m, 45gg), T850 hPa e NAO, applicando la correzione
 * di bias costiero su GEFS e SEAS5.
 */
(function () {
  'use strict';

  const LAT = 43.85;
  const LON = 10.32;
  const AZORES = [37.74, -25.67];
  const ICELAND = [64.15, -21.94];

  const MODELS = [
    { id: 'ecmwf_ifs025', name: 'ECMWF IFS', short: 'ECMWF', days: 15, weight: 0.35, hasWind: true },
    { id: 'ecmwf_aifs025', name: 'ECMWF AIFS (AI)', short: 'AIFS', days: 15, weight: 0.25, hasWind: false },
    { id: 'gfs_seamless', name: 'NOAA GEFS', short: 'GEFS', days: 35, weight: 0.25, hasWind: true },
    { id: 'gem_global', name: 'GEM Canadese', short: 'GEM', days: 16, weight: 0.15, hasWind: false },
  ];

  const MONTHS_IT = ['', 'Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  const REGIME_SHORT = {
    high_pressure: 'Alta Pressione',
    atlantic_wet: 'Atlantico / Piogge',
    cold_ne: 'Grecale / Fresco',
    variable: 'Variabile',
  };

  async function getJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function fetchModel(cfg) {
    const vars = ['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'pressure_msl_mean'];
    if (cfg.hasWind) vars.push('wind_speed_10m_max', 'wind_direction_10m_dominant');
    const url =
      `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${LAT}&longitude=${LON}` +
      `&daily=${vars.join(',')}&models=${cfg.id}&forecast_days=${cfg.days}&timezone=Europe/Rome`;
    const data = await getJson(url);
    const daily = data.daily || {};
    const times = daily.time || [];
    const suffixes = Object.keys(daily)
      .filter((k) => k === 'temperature_2m_max' || k.startsWith('temperature_2m_max_member'))
      .map((k) => k.slice('temperature_2m_max'.length))
      .sort();

    const days = {};
    for (let i = 0; i < times.length; i++) {
      const list = [];
      for (const suf of suffixes) {
        const tmax = daily[`temperature_2m_max${suf}`]?.[i];
        const tmin = daily[`temperature_2m_min${suf}`]?.[i];
        if (tmax == null || tmin == null) continue;
        list.push({
          tmax,
          tmin,
          tmean: 0.5 * (tmax + tmin),
          prec: daily[`precipitation_sum${suf}`]?.[i] ?? 0,
          mslp: daily[`pressure_msl_mean${suf}`]?.[i] ?? null,
          wspd: cfg.hasWind ? (daily[`wind_speed_10m_max${suf}`]?.[i] ?? null) : null,
          wdir: cfg.hasWind ? (daily[`wind_direction_10m_dominant${suf}`]?.[i] ?? null) : null,
        });
      }
      if (list.length) days[times[i]] = list;
    }
    return { ...cfg, memberCount: suffixes.length, days };
  }

  async function fetchSeas5() {
    const url =
      `https://seasonal-api.open-meteo.com/v1/seasonal?latitude=${LAT}&longitude=${LON}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=45&timezone=Europe/Rome`;
    const daily = (await getJson(url)).daily || {};
    const times = daily.time || [];
    const suffixes = Object.keys(daily)
      .filter((k) => k === 'temperature_2m_max' || k.startsWith('temperature_2m_max_member'))
      .map((k) => k.slice('temperature_2m_max'.length))
      .sort();
    const days = {};
    for (let i = 0; i < times.length; i++) {
      const list = [];
      for (const suf of suffixes) {
        const tmax = daily[`temperature_2m_max${suf}`]?.[i];
        const tmin = daily[`temperature_2m_min${suf}`]?.[i];
        if (tmax == null || tmin == null) continue;
        list.push({ tmax, tmin, tmean: 0.5 * (tmax + tmin), prec: daily[`precipitation_sum${suf}`]?.[i] ?? 0 });
      }
      if (list.length) days[times[i]] = list;
    }
    return { memberCount: suffixes.length, days };
  }

  async function fetchT850Model(mid, fdays, weight) {
    const url =
      `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${LAT}&longitude=${LON}` +
      `&hourly=temperature_850hPa&models=${mid}&forecast_days=${fdays}&timezone=UTC`;
    const hourly = (await getJson(url)).hourly || {};
    const times = hourly.time || [];
    const suffixes = Object.keys(hourly)
      .filter((k) => k === 'temperature_850hPa' || k.startsWith('temperature_850hPa_member'))
      .map((k) => k.slice('temperature_850hPa'.length));

    const byDate = {};
    for (let i = 0; i < times.length; i++) {
      const hh = times[i].slice(11, 13);
      if (hh !== '00' && hh !== '06' && hh !== '12' && hh !== '18') continue;
      const dStr = times[i].slice(0, 10);
      if (!byDate[dStr]) byDate[dStr] = suffixes.map(() => []);
      for (let s = 0; s < suffixes.length; s++) {
        const v = hourly[`temperature_850hPa${suffixes[s]}`]?.[i];
        if (v != null) byDate[dStr][s].push(v);
      }
    }
    const days = {};
    for (const [dStr, lists] of Object.entries(byDate)) {
      const vals = lists.filter((l) => l.length).map((l) => l.reduce((a, b) => a + b, 0) / l.length);
      if (vals.length) days[dStr] = vals;
    }
    return { id: mid, weight, days };
  }

  async function fetchNao() {
    try {
      const [az, ic] = await Promise.all([
        getJson(`https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${AZORES[0]}&longitude=${AZORES[1]}&daily=pressure_msl_mean&models=gfs_seamless&forecast_days=35&timezone=UTC`),
        getJson(`https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${ICELAND[0]}&longitude=${ICELAND[1]}&daily=pressure_msl_mean&models=gfs_seamless&forecast_days=35&timezone=UTC`),
      ]);
      const azD = az.daily || {};
      const icD = ic.daily || {};
      const times = azD.time || [];
      const suffixes = Object.keys(azD)
        .filter((k) => k === 'pressure_msl_mean' || k.startsWith('pressure_msl_mean_member'))
        .map((k) => k.slice('pressure_msl_mean'.length));
      const out = {};
      for (let i = 0; i < times.length; i++) {
        const dt = new Date(times[i] + 'T12:00:00Z');
        const doy = Math.floor((dt - new Date(Date.UTC(dt.getUTCFullYear(), 0, 0))) / 86400000);
        const climDp = 16.5 + 4.5 * Math.cos((2 * Math.PI * (doy - 15)) / 365);
        const climSd = 9.0 + 2.5 * Math.cos((2 * Math.PI * (doy - 15)) / 365);
        const vals = [];
        for (const suf of suffixes) {
          const pa = azD[`pressure_msl_mean${suf}`]?.[i];
          const pi = icD[`pressure_msl_mean${suf}`]?.[i];
          if (pa != null && pi != null) vals.push((pa - pi - climDp) / climSd);
        }
        if (vals.length) out[times[i]] = +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
      }
      return out;
    } catch {
      return {};
    }
  }

  function computeBias(refDays, targetDays, dates) {
    const dMax = [], dMin = [];
    for (const d of dates) {
      const r = refDays[d], t = targetDays[d];
      if (!r?.length || !t?.length) continue;
      const rMax = r.reduce((s, x) => s + x.tmax, 0) / r.length;
      const rMin = r.reduce((s, x) => s + x.tmin, 0) / r.length;
      const tMax = t.reduce((s, x) => s + x.tmax, 0) / t.length;
      const tMin = t.reduce((s, x) => s + x.tmin, 0) / t.length;
      dMax.push(rMax - tMax);
      dMin.push(rMin - tMin);
    }
    if (!dMax.length) return [0, 0];
    const clamp = (v) => +Math.max(-3.5, Math.min(3.5, v)).toFixed(2);
    return [clamp(dMax.reduce((a, b) => a + b, 0) / dMax.length), clamp(dMin.reduce((a, b) => a + b, 0) / dMin.length)];
  }

  function wPercentile(arr, p) {
    const valid = arr.filter(([v, w]) => v != null && w > 0).sort((a, b) => a[0] - b[0]);
    if (!valid.length) return null;
    const tot = valid.reduce((s, x) => s + x[1], 0);
    const target = (p / 100) * tot;
    let acc = 0;
    for (const [v, w] of valid) {
      acc += w;
      if (acc >= target) return v;
    }
    return valid[valid.length - 1][0];
  }

  function classify(m, climTmean) {
    const mslp = m.mslp ?? 1015;
    const anom = m.tmean - climTmean;
    const isSW = m.wdir != null && m.wdir >= 110 && m.wdir <= 275;
    if (m.prec >= 5.0 || (m.prec >= 2.0 && mslp < 1017.0) || (mslp <= 1011.0 && (m.prec >= 0.8 || isSW))) return 'atlantic_wet';
    const isNE = m.wdir != null && (m.wdir >= 335 || m.wdir <= 85);
    const isWindyNE = isNE && m.wspd != null && m.wspd >= 18.0;
    if ((mslp >= 1021.0 && m.prec < 2.5 && !isWindyNE) || (mslp >= 1024.0 && m.prec < 4.0 && !isWindyNE)) return 'high_pressure';
    if (isWindyNE && anom <= -0.6 && m.prec < 2.5) return 'cold_ne';
    if (anom <= -2.5 && mslp < 1021.0 && m.prec < 3.0) return 'cold_ne';
    if (mslp >= 1018.5 && m.prec < 2.0) return 'high_pressure';
    return 'variable';
  }

  function windSector(deg, spd) {
    if (spd != null && spd < 8.0) return 'Brezza / Calma';
    if (deg == null) return 'Variabile';
    const d = ((deg % 360) + 360) % 360;
    if (d >= 337.5 || d < 22.5) return 'Tramontana (N)';
    if (d < 67.5) return 'Grecale (NE)';
    if (d < 112.5) return 'Levante (E)';
    if (d < 157.5) return 'Scirocco (SE)';
    if (d < 202.5) return 'Ostro (S)';
    if (d < 247.5) return 'Libeccio (SO)';
    if (d < 292.5) return 'Ponente (O)';
    return 'Maestrale (NO)';
  }

  function formatWind(sec, spd) {
    if (sec === 'Brezza / Calma' || spd == null) return 'Brezza / Debole';
    return `${sec} ${spd < 15 ? 'debole' : spd < 26 ? 'moderato' : 'teso'}`;
  }

  function seaHint(sec, spd) {
    if (spd == null || spd < 13) return 'Mare calmo / poco mosso';
    if (/Libeccio|Ponente|Ostro|Scirocco/.test(sec)) return spd >= 28 ? 'Mare mosso / molto mosso' : 'Mare poco mosso / mosso';
    if (/Maestrale/.test(sec)) return 'Mare mosso al largo';
    if (/Grecale|Tramontana|Levante/.test(sec)) return 'Mare calmo sottocosta';
    return 'Mare poco mosso';
  }

  function estimateSnow(t850) {
    if (t850 == null || t850 > 4.5) return null;
    return Math.round(Math.max(0, 1500 + t850 * 155 - 300) / 50) * 50;
  }

  function fmtRange(s, e) {
    const [, m1, d1] = s.split('-').map(Number);
    const [, m2, d2] = e.split('-').map(Number);
    return m1 === m2 ? `${d1}–${d2} ${MONTHS_IT[m1]}` : `${d1} ${MONTHS_IT[m1]}–${d2} ${MONTHS_IT[m2]}`;
  }

  function segmentPhases(rows, K = 5, minL = 4, maxL = 8) {
    const n = rows.length;
    const feats = rows.map((r) => [
      r.regimes.high_pressure / 100,
      r.regimes.atlantic_wet / 100,
      r.regimes.cold_ne / 100,
      Math.max(-1, Math.min(1, r.anom_tmean / 5)) * 0.7,
      (r.rain_prob_1mm / 100) * 0.6,
    ]);
    const cost = (i, j) => {
      const len = j - i + 1;
      const means = feats[0].map((_, d) => {
        let s = 0;
        for (let t = i; t <= j; t++) s += feats[t][d];
        return s / len;
      });
      let v = 0;
      for (let t = i; t <= j; t++) for (let d = 0; d < means.length; d++) v += Math.pow(feats[t][d] - means[d], 2);
      return v + 0.015 * Math.pow(len - 6, 2);
    };
    const INF = 1e9;
    const dp = Array.from({ length: K + 1 }, () => Array(n + 1).fill(INF));
    const par = Array.from({ length: K + 1 }, () => Array(n + 1).fill(-1));
    dp[0][0] = 0;
    for (let k = 1; k <= K; k++) {
      for (let end = 1; end <= n; end++) {
        for (let start = Math.max(0, end - maxL); start <= Math.max(0, end - minL); start++) {
          if (dp[k - 1][start] >= INF) continue;
          const c = dp[k - 1][start] + cost(start, end - 1);
          if (c < dp[k][end]) {
            dp[k][end] = c;
            par[k][end] = start;
          }
        }
      }
    }
    const segs = [];
    let cur = n;
    for (let k = K; k >= 1; k--) {
      const prev = par[k][cur];
      if (prev === -1) {
        const step = Math.floor(n / K);
        return Array.from({ length: K }, (_, i) => [i * step, i === K - 1 ? n - 1 : (i + 1) * step - 1]);
      }
      segs.push([prev, cur - 1]);
      cur = prev;
    }
    return segs.reverse();
  }

  function phaseNote(dom, anom, rain, wind) {
    const tp = anom >= 1.2 ? 'temperature sopra media' : anom <= -1.2 ? 'temperature sotto media' : 'temperature in linea con il periodo';
    if (dom === 'high_pressure') return rain <= 20 ? `Stabilità anticiclonica con tempo asciutto e ${tp}.` : `Campo barico alto con schiarite prevalenti e ${tp}.`;
    if (dom === 'atlantic_wet') return `Passaggi perturbati tirrenici con piogge probabili e ${tp}.`;
    if (dom === 'cold_ne') return `Afflusso più fresco da NE (${wind.split(' ')[0]}), aria limpida e ${tp}.`;
    return `Fase di transizione con schiarite e veloci impulsi; ${tp}.`;
  }

  window.fetchLiveOutlook = async function () {
    const [climRes, naoRes, seas5Res, t850EcRes, t850GfRes, ...modelRes] = await Promise.allSettled([
      getJson('data/climatology.json'),
      fetchNao(),
      fetchSeas5(),
      fetchT850Model('ecmwf_ifs025', 15, 0.65),
      fetchT850Model('gfs_seamless', 35, 0.35),
      ...MODELS.map(fetchModel),
    ]);

    const climDays = climRes.status === 'fulfilled' ? climRes.value.days : {};
    const naoMap = naoRes.status === 'fulfilled' ? naoRes.value : {};
    const seas5 = seas5Res.status === 'fulfilled' ? seas5Res.value : null;
    const t850List = [t850EcRes, t850GfRes].filter((r) => r.status === 'fulfilled').map((r) => r.value);
    const loaded = modelRes.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    if (!loaded.length) throw new Error('Nessun modello raggiungibile');

    const gefs = loaded.find((m) => m.id === 'gfs_seamless') || loaded[0];
    const ecmwf = loaded.find((m) => m.id === 'ecmwf_ifs025');
    const allDates = Object.keys(gefs.days).sort().slice(0, 30);
    const first15 = allDates.slice(0, 15);
    const last15 = allDates.slice(15);

    const [gefsBMax, gefsBMin] = ecmwf ? computeBias(ecmwf.days, gefs.days, first15) : [0, 0];
    const [seasBMax, seasBMin] = ecmwf && seas5 ? computeBias(ecmwf.days, seas5.days, first15) : [0, 0];

    const daily = allDates.map((dStr, idx) => {
      const [, mo, da] = dStr.split('-').map(Number);
      const clim = climDays[dStr.slice(5)] || { tmax: 14, tmin: 8, tmean: 11 };
      const isExt = idx >= 15;
      const hasSeas = isExt && seas5?.days[dStr]?.length;
      const gefsShare = hasSeas ? 0.65 : 1.0;
      const seasShare = hasSeas ? 0.35 : 0.0;

      const avail = loaded.filter((m) => m.days[dStr]?.length);
      const totW = avail.reduce((s, m) => s + m.weight, 0);
      const vwTmax = [], vwTmin = [], vwTmean = [], vwMslp = [], vwWspd = [];
      const regW = { high_pressure: 0, atlantic_wet: 0, cold_ne: 0, variable: 0 };
      const windCounts = {};
      let rain1 = 0, rain10 = 0, membersCount = 0;

      for (const m of avail) {
        const list = m.days[dStr];
        membersCount += list.length;
        const baseW = m.weight / totW;
        const wTR = (isExt ? baseW * gefsShare : baseW) / list.length;
        const wSyn = baseW / list.length;
        const bMax = isExt && m.id === 'gfs_seamless' ? gefsBMax : 0;
        const bMin = isExt && m.id === 'gfs_seamless' ? gefsBMin : 0;

        for (const mem of list) {
          const tmaxC = mem.tmax + bMax;
          const tminC = mem.tmin + bMin;
          const tmeanC = 0.5 * (tmaxC + tminC);
          vwTmax.push([tmaxC, wTR]);
          vwTmin.push([tminC, wTR]);
          vwTmean.push([tmeanC, wTR]);
          if (mem.mslp != null) vwMslp.push([mem.mslp, wSyn]);
          if (mem.wspd != null) {
            vwWspd.push([mem.wspd, wSyn]);
            const sec = windSector(mem.wdir, mem.wspd);
            windCounts[sec] = (windCounts[sec] || 0) + wSyn;
          }
          regW[classify({ ...mem, tmax: tmaxC, tmin: tminC, tmean: tmeanC }, clim.tmean)] += wSyn;
          if (mem.prec >= 1.0) rain1 += wTR;
          if (mem.prec >= 10.0) rain10 += wTR;
        }
      }

      if (hasSeas) {
        const sList = seas5.days[dStr];
        membersCount += sList.length;
        const wS = seasShare / sList.length;
        for (const sm of sList) {
          const tmaxS = sm.tmax + seasBMax;
          const tminS = sm.tmin + seasBMin;
          vwTmax.push([tmaxS, wS]);
          vwTmin.push([tminS, wS]);
          vwTmean.push([0.5 * (tmaxS + tminS), wS]);
          if (sm.prec >= 1.0) rain1 += wS;
          if (sm.prec >= 10.0) rain10 += wS;
        }
      }

      const vw850 = [];
      const avail850 = t850List.filter((m) => m.days[dStr]?.length);
      const tot850 = avail850.reduce((s, m) => s + m.weight, 0);
      for (const m of avail850) {
        const vals = m.days[dStr];
        const wE = (m.weight / tot850) / vals.length;
        for (const v of vals) vw850.push([v, wE]);
      }
      const t850P10 = wPercentile(vw850, 10);
      const t850P50 = wPercentile(vw850, 50);
      const t850P90 = wPercentile(vw850, 90);

      const tmaxP10 = wPercentile(vwTmax, 10);
      const tmaxP50 = wPercentile(vwTmax, 50);
      const tmaxP90 = wPercentile(vwTmax, 90);
      const tminP10 = wPercentile(vwTmin, 10);
      const tminP50 = wPercentile(vwTmin, 50);
      const tminP90 = wPercentile(vwTmin, 90);
      const tmeanP50 = wPercentile(vwTmean, 50);
      const mslpP25 = wPercentile(vwMslp, 25) ?? 1015;
      const mslpP50 = wPercentile(vwMslp, 50) ?? 1015;
      const mslpP75 = wPercentile(vwMslp, 75) ?? 1015;
      const wspdP50 = wPercentile(vwWspd, 50);

      const regPct = {};
      for (const k of Object.keys(regW)) regPct[k] = Math.round(regW[k] * 100);
      const diff = 100 - Object.values(regPct).reduce((a, b) => a + b, 0);
      if (diff !== 0) regPct[Object.keys(regPct).sort((a, b) => regPct[b] - regPct[a])[0]] += diff;

      const spread = (tmaxP90 ?? 15) - (tmaxP10 ?? 10);
      const iqr = Math.max(0, mslpP75 - mslpP25);
      const cons = Math.max(...Object.values(regPct)) / 100;
      const decay = Math.max(0.32, 1 - 0.022 * idx);
      const conf = Math.round(Math.max(18, Math.min(96,
        100 * decay * Math.max(0.45, 1 - Math.max(0, spread - 2) * 0.055) * Math.max(0.55, 1 - Math.max(0, iqr - 3) * 0.03) * (0.72 + 0.28 * cons)
      )));

      return {
        date: dStr,
        day_index: idx + 1,
        label: `${da} ${MONTHS_IT[mo]}`,
        models_count: avail.length + (hasSeas ? 1 : 0),
        members_count: membersCount,
        tmax_p10: +tmaxP10.toFixed(1),
        tmax_p50: +tmaxP50.toFixed(1),
        tmax_p90: +tmaxP90.toFixed(1),
        tmin_p10: +tminP10.toFixed(1),
        tmin_p50: +tminP50.toFixed(1),
        tmin_p90: +tminP90.toFixed(1),
        tmean_p50: +tmeanP50.toFixed(1),
        t850_p10: t850P10 != null ? +t850P10.toFixed(1) : null,
        t850_p50: t850P50 != null ? +t850P50.toFixed(1) : null,
        t850_p90: t850P90 != null ? +t850P90.toFixed(1) : null,
        snow_level_m: estimateSnow(t850P50),
        clim_tmax: clim.tmax,
        clim_tmin: clim.tmin,
        clim_tmean: clim.tmean,
        anom_tmean: +(tmeanP50 - clim.tmean).toFixed(1),
        mslp_p50: +mslpP50.toFixed(1),
        rain_prob_1mm: Math.round(rain1 * 100),
        rain_prob_10mm: Math.round(rain10 * 100),
        wind_sector: Object.entries(windCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Variabile',
        wind_max_p50: wspdP50 != null ? +wspdP50.toFixed(1) : null,
        regimes: regPct,
        confidence: conf,
        nao: naoMap[dStr] ?? null,
      };
    });

    const segs = segmentPhases(daily, 5, 4, 8);
    const phases = segs.map(([sI, eI], idx) => {
      const ch = daily.slice(sI, eI + 1);
      const n = ch.length;
      const regAvg = {};
      for (const k of Object.keys(REGIME_SHORT)) regAvg[k] = Math.round(ch.reduce((s, d) => s + d.regimes[k], 0) / n);
      const diff = 100 - Object.values(regAvg).reduce((a, b) => a + b, 0);
      const sorted = Object.entries(regAvg).sort((a, b) => b[1] - a[1]);
      if (diff !== 0) {
        regAvg[sorted[0][0]] += diff;
        sorted[0][1] += diff;
      }
      const [domKey, domProb] = sorted[0];
      const tmin = Math.round(ch.reduce((s, d) => s + d.tmin_p50, 0) / n);
      const tmax = Math.round(ch.reduce((s, d) => s + d.tmax_p50, 0) / n);
      const anom = +(ch.reduce((s, d) => s + d.anom_tmean, 0) / n).toFixed(1);
      const rainAvg = Math.round(ch.reduce((s, d) => s + d.rain_prob_1mm, 0) / n);
      const mslpAvg = +(ch.reduce((s, d) => s + d.mslp_p50, 0) / n).toFixed(1);
      const confAvg = Math.round(ch.reduce((s, d) => s + d.confidence, 0) / n);
      const t850s = ch.map((d) => d.t850_p50).filter((v) => v != null);
      const t850Avg = t850s.length ? +(t850s.reduce((a, b) => a + b, 0) / t850s.length).toFixed(1) : null;

      const wFreq = {};
      ch.forEach((d) => { wFreq[d.wind_sector] = (wFreq[d.wind_sector] || 0) + 1; });
      const rawWind = Object.entries(wFreq).sort((a, b) => b[1] - a[1])[0][0];
      const wspds = ch.map((d) => d.wind_max_p50).filter((v) => v != null);
      const wAvg = wspds.length ? wspds.reduce((a, b) => a + b, 0) / wspds.length : null;
      const windFmt = formatWind(rawWind, wAvg);

      return {
        id: idx + 1,
        start_index: sI,
        end_index: eI,
        days_count: n,
        label: fmtRange(ch[0].date, ch[n - 1].date),
        dominant_regime: domKey,
        dominant_short: REGIME_SHORT[domKey],
        dominant_prob: domProb,
        regime_probs: regAvg,
        tmin,
        tmax,
        t850_avg: t850Avg,
        snow_level_m: estimateSnow(t850Avg),
        anom_tmean: anom,
        rain_prob_avg: rainAvg,
        mslp_avg: mslpAvg,
        wind_dominant: windFmt,
        sea_hint: seaHint(rawWind, wAvg),
        confidence_label: confAvg >= 62 ? 'Alta' : confAvg >= 38 ? 'Media' : 'Tendenza',
        source_scope: eI < 15 ? '4 Modelli (154m)' : sI < 15 ? 'Misto → 82m' : 'GEFS + SEAS5 (82m)',
        summary: phaseNote(domKey, anom, rainAvg, windFmt),
      };
    });

    const modelComp = loaded.map((m) => {
      const tmaxs = [], tmins = [], precs = [], mslps = [];
      for (const d of first15) {
        const list = m.days[d];
        if (!list?.length) continue;
        tmaxs.push([...list.map((x) => x.tmax)].sort((a, b) => a - b)[Math.floor(list.length / 2)]);
        tmins.push([...list.map((x) => x.tmin)].sort((a, b) => a - b)[Math.floor(list.length / 2)]);
        precs.push(list.reduce((s, x) => s + x.prec, 0) / list.length);
        const mp = list.map((x) => x.mslp).filter((v) => v != null);
        if (mp.length) mslps.push(mp.reduce((a, b) => a + b, 0) / mp.length);
      }
      return {
        short: m.short,
        members: m.memberCount,
        tmax_15d: +(tmaxs.reduce((a, b) => a + b, 0) / tmaxs.length).toFixed(1),
        tmin_15d: +(tmins.reduce((a, b) => a + b, 0) / tmins.length).toFixed(1),
        prec_15d_sum: +precs.reduce((a, b) => a + b, 0).toFixed(1),
        mslp_15d: mslps.length ? +(mslps.reduce((a, b) => a + b, 0) / mslps.length).toFixed(1) : null,
      };
    });

    const tSp = Math.max(...modelComp.map((x) => x.tmax_15d)) - Math.min(...modelComp.map((x) => x.tmax_15d));
    const pSp = Math.max(...modelComp.map((x) => x.prec_15d_sum)) - Math.min(...modelComp.map((x) => x.prec_15d_sum));
    const agrLabel = tSp <= 1.2 && pSp <= 25 ? 'Alto' : tSp <= 2.4 && pSp <= 50 ? 'Discreto' : 'Divergente';

    const extModels = [];
    for (const [name, mDays, bMax, bMin, nMem] of [
      ['NOAA GEFS', gefs.days, gefsBMax, gefsBMin, gefs.memberCount],
      ['ECMWF SEAS5', seas5?.days || {}, seasBMax, seasBMin, seas5?.memberCount || 0],
    ]) {
      const anoms = [], rps = [], tmaxs = [], tmins = [];
      for (const d of last15) {
        const list = mDays[d];
        if (!list?.length) continue;
        const clim = climDays[d.slice(5)] || { tmean: 11 };
        const tmx = list.reduce((s, x) => s + x.tmax + bMax, 0) / list.length;
        const tmn = list.reduce((s, x) => s + x.tmin + bMin, 0) / list.length;
        tmaxs.push(tmx);
        tmins.push(tmn);
        anoms.push(0.5 * (tmx + tmn) - clim.tmean);
        rps.push((100 * list.filter((x) => x.prec >= 1.0).length) / list.length);
      }
      if (tmaxs.length) {
        extModels.push({
          name,
          members: nMem,
          tmin_16_30: +(tmins.reduce((a, b) => a + b, 0) / tmins.length).toFixed(1),
          tmax_16_30: +(tmaxs.reduce((a, b) => a + b, 0) / tmaxs.length).toFixed(1),
          anom_16_30: +(anoms.reduce((a, b) => a + b, 0) / anoms.length).toFixed(1),
          rain_prob_16_30: Math.round(rps.reduce((a, b) => a + b, 0) / rps.length),
        });
      }
    }
    let extAgree = 'Parziale';
    if (extModels.length === 2) {
      const da = Math.abs(extModels[0].anom_16_30 - extModels[1].anom_16_30);
      const dr = Math.abs(extModels[0].rain_prob_16_30 - extModels[1].rain_prob_16_30);
      extAgree = da <= 1.2 && dr <= 15 ? 'Concordi' : da <= 2.2 ? 'Parziale' : 'Divergenti';
    }

    const n12 = daily.slice(0, 15).map((d) => d.nao).filter((v) => v != null);
    const n34 = daily.slice(15).map((d) => d.nao).filter((v) => v != null);

    return {
      meta: {
        generated_at_utc: new Date().toISOString(),
        is_live: true,
        total_members_15d: loaded.reduce((s, m) => s + m.memberCount, 0),
        gefs_bias_correction: { tmax: gefsBMax, tmin: gefsBMin },
      },
      phases,
      daily,
      model_comparison: modelComp,
      model_agreement: { label: agrLabel },
      extended_comparison: { agreement: extAgree, models: extModels },
      nao: {
        days_1_15: n12.length ? +(n12.reduce((a, b) => a + b, 0) / n12.length).toFixed(2) : null,
        days_16_30: n34.length ? +(n34.reduce((a, b) => a + b, 0) / n34.length).toFixed(2) : null,
      },
    };
  };
})();
