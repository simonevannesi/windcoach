#!/usr/bin/env python3
"""
Motore meteorologico sub-stagionale (0-30 giorni) per la Costa Nord Toscana
(Versilia / Viareggio / Massa: 43.87N, 10.24E).

Scarica gli ensemble multi-modello da Open-Meteo (ECMWF IFS 51m, ECMWF AIFS 51m,
NOAA GEFS 31m fino a 35gg, GEM 21m), calcola l'indice NAO (Azzorre-Islanda),
confronta con la climatologia 1991-2020 (ERA5) e segmenta automaticamente
i prossimi 30 giorni in fasi sinottiche omogenee.

Dipendenze: solo libreria standard Python 3.
"""

import json
import math
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLIM_PATH = ROOT / "data" / "climatology.json"
OUT_PATH = ROOT / "data" / "outlook.json"

LAT = 43.87
LON = 10.24
LOCATION_NAME = "Versilia / Viareggio / Massa"
REGION_NAME = "Costa Nord Toscana"

# Coordinate per indice NAO (dipolo Azzorre - Islanda)
AZORES = (37.74, -25.67)
ICELAND = (64.15, -21.94)

MODELS = [
    {
        "id": "ecmwf_ifs025",
        "name": "ECMWF IFS",
        "short": "ECMWF",
        "days": 15,
        "weight": 0.35,
        "has_wind": True,
    },
    {
        "id": "ecmwf_aifs025",
        "name": "ECMWF AIFS (AI)",
        "short": "AIFS",
        "days": 15,
        "weight": 0.25,
        "has_wind": False,
    },
    {
        "id": "gfs_seamless",
        "name": "NOAA GEFS",
        "short": "GEFS",
        "days": 35,
        "weight": 0.25,
        "has_wind": True,
    },
    {
        "id": "gem_global",
        "name": "GEM Canadese",
        "short": "GEM",
        "days": 16,
        "weight": 0.15,
        "has_wind": False,
    },
]

MONTHS_IT = [
    "", "Gen", "Feb", "Mar", "Apr", "Mag", "Giu",
    "Lug", "Ago", "Set", "Ott", "Nov", "Dic"
]

REGIME_META = {
    "high_pressure": {
        "label": "Alta Pressione",
        "short": "Alta Pressione",
        "icon": "sun",
    },
    "atlantic_wet": {
        "label": "Flusso Atlantico / Piogge",
        "short": "Atlantico / Piogge",
        "icon": "rain",
    },
    "cold_ne": {
        "label": "Correnti da NE / Fresco",
        "short": "Grecale / Fresco",
        "icon": "wind",
    },
    "variable": {
        "label": "Variabile / Interlocutorio",
        "short": "Variabile",
        "icon": "cloud",
    },
}


def fetch_json(url: str, timeout: int = 35):
    req = urllib.request.Request(url, headers={"User-Agent": "MeteoVersilia30d/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_model_ensemble(model_cfg: dict):
    daily_vars = [
        "temperature_2m_max",
        "temperature_2m_min",
        "precipitation_sum",
        "pressure_msl_mean",
    ]
    if model_cfg["has_wind"]:
        daily_vars.extend(["wind_speed_10m_max", "wind_direction_10m_dominant"])

    url = (
        f"https://ensemble-api.open-meteo.com/v1/ensemble"
        f"?latitude={LAT}&longitude={LON}"
        f"&daily={','.join(daily_vars)}"
        f"&models={model_cfg['id']}"
        f"&forecast_days={model_cfg['days']}"
        f"&timezone=Europe/Rome"
    )
    print(f"  -> Scarico {model_cfg['name']} ({model_cfg['days']}gg)...")
    data = fetch_json(url)
    daily = data.get("daily", {})
    times = daily.get("time", [])

    # Trova tutti i suffissi membro (es. "", "_member01", "_member02", ...)
    member_suffixes = []
    for k in daily.keys():
        if k == "temperature_2m_max":
            member_suffixes.append("")
        elif k.startswith("temperature_2m_max_member"):
            member_suffixes.append(k[len("temperature_2m_max"):])
    member_suffixes.sort()

    members_by_date = {}
    for i, d_str in enumerate(times):
        day_members = []
        for suf in member_suffixes:
            tmax = daily.get(f"temperature_2m_max{suf}", [None] * len(times))[i]
            tmin = daily.get(f"temperature_2m_min{suf}", [None] * len(times))[i]
            prec = daily.get(f"precipitation_sum{suf}", [None] * len(times))[i]
            mslp = daily.get(f"pressure_msl_mean{suf}", [None] * len(times))[i]
            wspd = daily.get(f"wind_speed_10m_max{suf}", [None] * len(times))[i] if model_cfg["has_wind"] else None
            wdir = daily.get(f"wind_direction_10m_dominant{suf}", [None] * len(times))[i] if model_cfg["has_wind"] else None

            if tmax is None or tmin is None:
                continue
            day_members.append({
                "tmax": float(tmax),
                "tmin": float(tmin),
                "tmean": 0.5 * (float(tmax) + float(tmin)),
                "prec": float(prec) if prec is not None else 0.0,
                "mslp": float(mslp) if mslp is not None else None,
                "wspd": float(wspd) if wspd is not None else None,
                "wdir": float(wdir) if wdir is not None else None,
            })
        if day_members:
            members_by_date[d_str] = day_members

    print(f"     OK: {len(members_by_date)} giorni, {len(member_suffixes)} membri")
    return {
        "id": model_cfg["id"],
        "name": model_cfg["name"],
        "short": model_cfg["short"],
        "weight": model_cfg["weight"],
        "member_count": len(member_suffixes),
        "days": members_by_date,
    }


def fetch_nao_ensemble():
    """Calcola indice NAO normalizzato dal dipolo di pressione Azzorre - Islanda (GEFS 35gg)."""
    print("  -> Calcolo indice NAO (Azzorre - Islanda, GEFS 35gg)...")
    try:
        az_url = (
            f"https://ensemble-api.open-meteo.com/v1/ensemble"
            f"?latitude={AZORES[0]}&longitude={AZORES[1]}"
            f"&daily=pressure_msl_mean&models=gfs_seamless&forecast_days=35&timezone=UTC"
        )
        ic_url = (
            f"https://ensemble-api.open-meteo.com/v1/ensemble"
            f"?latitude={ICELAND[0]}&longitude={ICELAND[1]}"
            f"&daily=pressure_msl_mean&models=gfs_seamless&forecast_days=35&timezone=UTC"
        )
        az = fetch_json(az_url)["daily"]
        ic = fetch_json(ic_url)["daily"]
        times = az["time"]
        suffixes = [
            k[len("pressure_msl_mean"):]
            for k in az.keys()
            if k == "pressure_msl_mean" or k.startswith("pressure_msl_mean_member")
        ]
        nao_by_date = {}
        for i, d_str in enumerate(times):
            dt = datetime.strptime(d_str, "%Y-%m-%d")
            doy = dt.timetuple().tm_yday
            # Climatologia stagionale approssimata del dipolo Ponta Delgada - Reykjavik
            clim_dp = 16.5 + 4.5 * math.cos(2 * math.pi * (doy - 15) / 365.0)
            clim_sd = 9.0 + 2.5 * math.cos(2 * math.pi * (doy - 15) / 365.0)
            vals = []
            for suf in suffixes:
                pa = az.get(f"pressure_msl_mean{suf}", [None] * len(times))[i]
                pi = ic.get(f"pressure_msl_mean{suf}", [None] * len(times))[i]
                if pa is not None and pi is not None:
                    vals.append((pa - pi - clim_dp) / clim_sd)
            if vals:
                vals.sort()
                nao_by_date[d_str] = {
                    "mean": round(sum(vals) / len(vals), 2),
                    "p25": round(vals[int(0.25 * (len(vals) - 1))], 2),
                    "p75": round(vals[int(0.75 * (len(vals) - 1))], 2),
                }
        print(f"     OK NAO: {len(nao_by_date)} giorni")
        return nao_by_date
    except Exception as e:
        print(f"     WARN NAO fallito: {e}")
        return {}


def weighted_percentile(values_weights, p: float):
    """Calcola il percentile pesato (p in 0..100) da lista di (val, weight)."""
    valid = [(v, w) for v, w in values_weights if v is not None and w > 0]
    if not valid:
        return None
    valid.sort(key=lambda x: x[0])
    total_w = sum(w for _, w in valid)
    target = (p / 100.0) * total_w
    acc = 0.0
    for v, w in valid:
        acc += w
        if acc >= target:
            return v
    return valid[-1][0]


def classify_member_regime(m: dict, clim_tmean: float) -> str:
    """Classifica un singolo membro ensemble in uno dei 4 regimi sinottici per la Versilia."""
    prec = m["prec"]
    mslp = m["mslp"] if m["mslp"] is not None else 1015.0
    anom = m["tmean"] - clim_tmean
    wdir = m["wdir"]
    wspd = m["wspd"]

    # 1. Perturbato / Flusso Atlantico-Tirrenico (pioggia significativa >=5mm oppure >=2mm con pressione non alta)
    is_southerly_west = (wdir is not None and 110 <= wdir <= 275)
    if prec >= 5.0 or (prec >= 2.0 and mslp < 1017.0) or (mslp <= 1011.0 and (prec >= 0.8 or is_southerly_west)):
        return "atlantic_wet"

    # 2. Correnti da Nord-Est / Freddo secco (Tramontana - Grecale)
    is_ne = (wdir is not None and (wdir >= 335 or wdir <= 85))
    if anom <= -2.0 and prec < 3.0:
        return "cold_ne"
    if is_ne and anom <= -0.6 and (wspd is None or wspd >= 16.0) and prec < 2.0:
        return "cold_ne"

    # 3. Alta Pressione / Stabile
    if (mslp >= 1019.0 and prec < 2.5) or (mslp >= 1022.0 and prec < 4.0):
        return "high_pressure"

    # 4. Variabile / Interlocutorio
    return "variable"


def wind_sector_versilia(deg: float, spd: float) -> str:
    if spd is not None and spd < 8.0:
        return "Brezza / Calma"
    if deg is None:
        return "Variabile"
    d = deg % 360
    if d >= 337.5 or d < 22.5:
        return "Tramontana (N)"
    if d < 67.5:
        return "Grecale (NE)"
    if d < 112.5:
        return "Levante (E)"
    if d < 157.5:
        return "Scirocco (SE)"
    if d < 202.5:
        return "Ostro (S)"
    if d < 247.5:
        return "Libeccio (SO)"
    if d < 292.5:
        return "Ponente (O)"
    return "Maestrale (NO)"


def format_wind_with_intensity(sector: str, spd_p50: float) -> str:
    if sector == "Brezza / Calma" or spd_p50 is None:
        return "Brezza / Debole"
    if spd_p50 < 15:
        inten = "debole"
    elif spd_p50 < 26:
        inten = "moderato"
    else:
        inten = "teso"
    return f"{sector} {inten}"


def sea_hint_from_wind(sector: str, spd_p50: float) -> str:
    if spd_p50 is None or spd_p50 < 13:
        return "Mare calmo / poco mosso"
    if any(k in sector for k in ("Libeccio", "Ponente", "Ostro", "Scirocco")):
        if spd_p50 >= 28:
            return "Mare mosso / molto mosso"
        return "Mare poco mosso / mosso"
    if any(k in sector for k in ("Maestrale",)):
        return "Mare mosso al largo"
    if any(k in sector for k in ("Grecale", "Tramontana", "Levante")):
        return "Mare calmo sottocosta"
    return "Mare poco mosso"


def format_date_range_it(start_str: str, end_str: str) -> str:
    d1 = datetime.strptime(start_str, "%Y-%m-%d")
    d2 = datetime.strptime(end_str, "%Y-%m-%d")
    if d1.month == d2.month:
        return f"{d1.day}–{d2.day} {MONTHS_IT[d1.month]}"
    return f"{d1.day} {MONTHS_IT[d1.month]}–{d2.day} {MONTHS_IT[d2.month]}"


def segment_phases(daily_rows: list, k_phases: int = 5, min_len: int = 4, max_len: int = 8):
    """
    Segmenta i 30 giorni in k_phases fasi sinottiche omogenee tramite
    programmazione dinamica (minimizza la varianza intra-fase di regimi e anomalia termica).
    """
    n = len(daily_rows)
    if n <= min_len:
        return [(0, n - 1)]

    # Vettore normalizzato per giorno
    feats = []
    for r in daily_rows:
        p = r["regimes"]
        feats.append([
            p["high_pressure"] / 100.0,
            p["atlantic_wet"] / 100.0,
            p["cold_ne"] / 100.0,
            max(-1.0, min(1.0, r["anom_tmean"] / 5.0)) * 0.7,
            r["rain_prob_1mm"] / 100.0 * 0.6,
        ])

    def seg_cost(i, j):
        length = j - i + 1
        dim = len(feats[0])
        means = [sum(feats[t][d] for t in range(i, j + 1)) / length for d in range(dim)]
        var_sum = 0.0
        for t in range(i, j + 1):
            for d in range(dim):
                diff = feats[t][d] - means[d]
                var_sum += diff * diff
        # Leggera penalità se il segmento è molto corto o molto lungo rispetto a ~6gg
        len_pen = 0.015 * ((length - 6.0) ** 2)
        return var_sum + len_pen

    INF = 1e9
    dp = [[INF] * (n + 1) for _ in range(k_phases + 1)]
    parent = [[-1] * (n + 1) for _ in range(k_phases + 1)]
    dp[0][0] = 0.0

    for k in range(1, k_phases + 1):
        for end in range(1, n + 1):
            for start in range(max(0, end - max_len), max(0, end - min_len + 1)):
                if dp[k - 1][start] >= INF:
                    continue
                c = dp[k - 1][start] + seg_cost(start, end - 1)
                if c < dp[k][end]:
                    dp[k][end] = c
                    parent[k][end] = start

    # Ricostruisci segmenti
    segs = []
    cur = n
    for k in range(k_phases, 0, -1):
        prev = parent[k][cur]
        if prev == -1:
            # Fallback uniforme se i vincoli non hanno soluzione
            step = n // k_phases
            return [(i * step, (n - 1 if i == k_phases - 1 else (i + 1) * step - 1)) for i in range(k_phases)]
        segs.append((prev, cur - 1))
        cur = prev
    segs.reverse()
    return segs


def build_phase_summary_text(dom_key: str, dom_prob: int, anom: float, rain_avg: int, wind_sec: str, lead_day: int) -> str:
    temp_phrase = (
        "temperature sopra media" if anom >= 1.2
        else "temperature sotto media" if anom <= -1.2
        else "temperature in linea con il periodo"
    )
    if dom_key == "high_pressure":
        if rain_avg <= 20:
            return f"Prevale stabilità anticiclonica con tempo asciutto e {temp_phrase}."
        return f"Tendenza a campo barico alto con schiarite prevalenti, {temp_phrase} e solo isolati disturbi."
    if dom_key == "atlantic_wet":
        if "Libeccio" in wind_sec or "Scirocco" in wind_sec:
            return f"Passaggi perturbati tirrenici con piogge probabili, {wind_sec.lower()} e {temp_phrase}."
        return f"Flusso atlantico attivo con fasi piovose frequenti sulla costa apuano-versiliese e {temp_phrase}."
    if dom_key == "cold_ne":
        return f"Afflusso più fresco dai quadranti nord-orientali ({wind_sec.split()[0]}), aria limpida e {temp_phrase}."
    # variable
    if lead_day >= 18:
        return f"Scenario aperto senza un segnale dominante netto; {temp_phrase} e alternanza tra schiarite e veloci passaggi."
    return f"Fase di transizione con alternanza tra pause asciutte e veloci impulsi nuvolosi; {temp_phrase}."


def build_executive_summary(phases: list, nao_trend: dict) -> str:
    p1 = phases[0]
    shift = next((p for p in phases[1:] if p["dominant_regime"] != p1["dominant_regime"]), None)
    avg_anom = sum(p["anom_tmean"] * p["days_count"] for p in phases) / sum(p["days_count"] for p in phases)
    wet_phases = [p["label"] for p in phases if p["dominant_regime"] == "atlantic_wet" or p["rain_prob_avg"] >= 45]
    high_phases = [p["label"] for p in phases if p["dominant_regime"] == "high_pressure"]

    parts = []
    if shift:
        parts.append(
            f"Avvio ({p1['label']}) orientato a {p1['dominant_label'].lower()} ({p1['dominant_prob']}%), "
            f"poi cambio di circolazione verso {shift['dominant_label'].lower()} dal {shift['label']}."
        )
    else:
        parts.append(
            f"Impianto persistente su {p1['dominant_label'].lower()} per gran parte del mese ({p1['dominant_prob']}% in avvio)."
        )
    if avg_anom >= 1.0:
        parts.append(f"Bilancio termico a 30 giorni più mite della norma (+{avg_anom:.1f}°C).")
    elif avg_anom <= -1.0:
        parts.append(f"Bilancio termico a 30 giorni più fresco della norma ({avg_anom:.1f}°C).")
    else:
        parts.append(f"Temperature medie complessive in linea con la climatologia 1991–2020 ({avg_anom:+.1f}°C).")

    if wet_phases:
        parts.append(f"Finestre più esposte a piogge: {', '.join(wet_phases[:2])}.")
    elif high_phases:
        parts.append(f"Fasi più stabili attese su: {', '.join(high_phases[:2])}.")

    return " ".join(parts)


def main():
    print("=== Meteo Versilia 30gg — Elaborazione Ensemble ===")
    clim_data = json.loads(CLIM_PATH.read_text(encoding="utf-8"))["days"]

    loaded_models = []
    for m_cfg in MODELS:
        try:
            loaded_models.append(fetch_model_ensemble(m_cfg))
        except Exception as e:
            print(f"  WARN modello {m_cfg['id']} saltato: {e}")

    if not loaded_models:
        raise RuntimeError("Nessun modello ensemble scaricato!")

    nao_by_date = fetch_nao_ensemble()

    # Trova le 30 date a partire da oggi (basate su GEFS che copre 35gg)
    gefs = next((m for m in loaded_models if m["id"] == "gfs_seamless"), loaded_models[0])
    all_dates = sorted(gefs["days"].keys())[:30]

    daily_rows = []
    for idx, d_str in enumerate(all_dates):
        dt = datetime.strptime(d_str, "%Y-%m-%d")
        mmdd = dt.strftime("%m-%d")
        clim = clim_data.get(mmdd, clim_data["01-01"])

        # Raccogli modelli disponibili in questo giorno
        avail_models = [m for m in loaded_models if d_str in m["days"] and len(m["days"][d_str]) > 0]
        total_model_w = sum(m["weight"] for m in avail_models)

        vw_tmax, vw_tmin, vw_tmean, vw_mslp, vw_prec, vw_wspd = [], [], [], [], [], []
        regime_w = {"high_pressure": 0.0, "atlantic_wet": 0.0, "cold_ne": 0.0, "variable": 0.0}
        rain1_w = 0.0
        rain10_w = 0.0
        wind_sectors = Counter()
        total_members = 0

        for m in avail_models:
            m_list = m["days"][d_str]
            n_mem = len(m_list)
            total_members += n_mem
            # Peso di ogni singolo membro di questo modello (normalizzato)
            w_each = (m["weight"] / total_model_w) / n_mem
            for mem in m_list:
                vw_tmax.append((mem["tmax"], w_each))
                vw_tmin.append((mem["tmin"], w_each))
                vw_tmean.append((mem["tmean"], w_each))
                vw_prec.append((mem["prec"], w_each))
                if mem["mslp"] is not None:
                    vw_mslp.append((mem["mslp"], w_each))
                if mem["wspd"] is not None:
                    vw_wspd.append((mem["wspd"], w_each))
                    sec = wind_sector_versilia(mem["wdir"], mem["wspd"])
                    wind_sectors[sec] += w_each

                reg = classify_member_regime(mem, clim["tmean"])
                regime_w[reg] += w_each
                if mem["prec"] >= 1.0:
                    rain1_w += w_each
                if mem["prec"] >= 10.0:
                    rain10_w += w_each

        tmax_p10 = weighted_percentile(vw_tmax, 10)
        tmax_p50 = weighted_percentile(vw_tmax, 50)
        tmax_p90 = weighted_percentile(vw_tmax, 90)
        tmin_p10 = weighted_percentile(vw_tmin, 10)
        tmin_p50 = weighted_percentile(vw_tmin, 50)
        tmin_p90 = weighted_percentile(vw_tmin, 90)
        tmean_p50 = weighted_percentile(vw_tmean, 50)
        mslp_p25 = weighted_percentile(vw_mslp, 25) or 1015.0
        mslp_p50 = weighted_percentile(vw_mslp, 50) or 1015.0
        mslp_p75 = weighted_percentile(vw_mslp, 75) or 1015.0
        prec_p50 = weighted_percentile(vw_prec, 50) or 0.0
        prec_p90 = weighted_percentile(vw_prec, 90) or 0.0
        wspd_p50 = weighted_percentile(vw_wspd, 50)

        # Normalizza probabilità regimi a somma 100
        reg_pct = {k: int(round(v * 100)) for k, v in regime_w.items()}
        diff = 100 - sum(reg_pct.values())
        if diff != 0:
            max_k = max(reg_pct, key=reg_pct.get)
            reg_pct[max_k] += diff

        # Calcola indice di affidabilità (0..100) da spread Tmax, spread MSLP, consenso regime e lead time
        tmax_spread = (tmax_p90 - tmax_p10) if (tmax_p90 is not None and tmax_p10 is not None) else 6.0
        mslp_iqr = max(0.0, mslp_p75 - mslp_p25)
        consensus = max(reg_pct.values()) / 100.0
        lead_decay = max(0.32, 1.0 - 0.022 * idx)
        raw_conf = (
            100.0 * lead_decay
            * max(0.45, 1.0 - max(0.0, tmax_spread - 2.0) * 0.055)
            * max(0.55, 1.0 - max(0.0, mslp_iqr - 3.0) * 0.03)
            * (0.72 + 0.28 * consensus)
        )
        conf_score = int(round(max(18, min(96, raw_conf))))

        dom_wind = wind_sectors.most_common(1)[0][0] if wind_sectors else "Variabile"
        nao_day = nao_by_date.get(d_str)

        daily_rows.append({
            "date": d_str,
            "day_index": idx + 1,
            "label": f"{dt.day} {MONTHS_IT[dt.month]}",
            "models_count": len(avail_models),
            "members_count": total_members,
            "tmax_p10": round(tmax_p10, 1),
            "tmax_p50": round(tmax_p50, 1),
            "tmax_p90": round(tmax_p90, 1),
            "tmin_p10": round(tmin_p10, 1),
            "tmin_p50": round(tmin_p50, 1),
            "tmin_p90": round(tmin_p90, 1),
            "tmean_p50": round(tmean_p50, 1),
            "clim_tmax": clim["tmax"],
            "clim_tmin": clim["tmin"],
            "clim_tmean": clim["tmean"],
            "anom_tmean": round(tmean_p50 - clim["tmean"], 1),
            "mslp_p50": round(mslp_p50, 1),
            "mslp_iqr": round(mslp_iqr, 1),
            "rain_prob_1mm": int(round(rain1_w * 100)),
            "rain_prob_10mm": int(round(rain10_w * 100)),
            "prec_p50": round(prec_p50, 1),
            "prec_p90": round(prec_p90, 1),
            "wind_sector": dom_wind,
            "wind_max_p50": round(wspd_p50, 1) if wspd_p50 is not None else None,
            "regimes": reg_pct,
            "confidence": conf_score,
            "nao": nao_day["mean"] if nao_day else None,
        })

    # Segmentazione in 5 fasi sinottiche (da 4 a 8 giorni ciascuna)
    segments = segment_phases(daily_rows, k_phases=5, min_len=4, max_len=8)
    phases = []
    for p_idx, (s_i, e_i) in enumerate(segments):
        chunk = daily_rows[s_i: e_i + 1]
        n_d = len(chunk)
        reg_avg = {}
        for k in REGIME_META.keys():
            reg_avg[k] = int(round(sum(d["regimes"][k] for d in chunk) / n_d))
        diff = 100 - sum(reg_avg.values())
        if diff != 0:
            mk = max(reg_avg, key=reg_avg.get)
            reg_avg[mk] += diff

        sorted_regs = sorted(reg_avg.items(), key=lambda x: x[1], reverse=True)
        dom_key, dom_prob = sorted_regs[0]
        sec_key, sec_prob = sorted_regs[1]

        tmin_avg = round(sum(d["tmin_p50"] for d in chunk) / n_d)
        tmax_avg = round(sum(d["tmax_p50"] for d in chunk) / n_d)
        anom_avg = round(sum(d["anom_tmean"] for d in chunk) / n_d, 1)
        rain_avg = int(round(sum(d["rain_prob_1mm"] for d in chunk) / n_d))
        rain10_max = max(d["rain_prob_10mm"] for d in chunk)
        wet_days_exp = round(sum(d["rain_prob_1mm"] for d in chunk) / 100.0, 1)
        mslp_avg = round(sum(d["mslp_p50"] for d in chunk) / n_d, 1)
        conf_avg = int(round(sum(d["confidence"] for d in chunk) / n_d))

        conf_label = "Alta" if conf_avg >= 62 else ("Media" if conf_avg >= 38 else "Tendenza")

        wind_counts = Counter(d["wind_sector"] for d in chunk)
        dom_wind_raw = wind_counts.most_common(1)[0][0]
        wspds = [d["wind_max_p50"] for d in chunk if d["wind_max_p50"] is not None]
        wspd_avg = round(sum(wspds) / len(wspds), 1) if wspds else None
        dom_wind = format_wind_with_intensity(dom_wind_raw, wspd_avg)
        sea_hint = sea_hint_from_wind(dom_wind_raw, wspd_avg)

        summary_txt = build_phase_summary_text(dom_key, dom_prob, anom_avg, rain_avg, dom_wind, s_i + 1)

        phases.append({
            "id": p_idx + 1,
            "start_date": chunk[0]["date"],
            "end_date": chunk[-1]["date"],
            "start_index": s_i,
            "end_index": e_i,
            "days_count": n_d,
            "label": format_date_range_it(chunk[0]["date"], chunk[-1]["date"]),
            "dominant_regime": dom_key,
            "dominant_label": REGIME_META[dom_key]["label"],
            "dominant_short": REGIME_META[dom_key]["short"],
            "dominant_prob": dom_prob,
            "secondary_regime": sec_key if sec_prob >= 22 else None,
            "secondary_label": REGIME_META[sec_key]["short"] if sec_prob >= 22 else None,
            "secondary_prob": sec_prob if sec_prob >= 22 else None,
            "regime_probs": reg_avg,
            "tmin": tmin_avg,
            "tmax": tmax_avg,
            "anom_tmean": anom_avg,
            "rain_prob_avg": rain_avg,
            "rain10_peak": rain10_max,
            "wet_days_expected": wet_days_exp,
            "mslp_avg": mslp_avg,
            "wind_dominant": dom_wind,
            "wind_max_avg": wspd_avg,
            "sea_hint": sea_hint,
            "confidence_score": conf_avg,
            "confidence_label": conf_label,
            "source_scope": "Multi-Modello (4)" if e_i < 15 else ("Misto → GEFS" if s_i < 15 else "GEFS 31m"),
            "summary": summary_txt,
        })

    # Confronto modelli sui primi 15 giorni
    first_15 = all_dates[:15]
    model_comparison = []
    for m in loaded_models:
        tmaxs, tmins, precs_tot, mslps = [], [], [], []
        # Calcola per ogni membro la media sui 15 giorni
        n_days_avail = sum(1 for d in first_15 if d in m["days"])
        if n_days_avail == 0:
            continue
        # Mediana giornaliera del modello
        day_tmax_meds, day_tmin_meds, day_prec_meds, day_mslp_meds = [], [], [], []
        for d in first_15:
            if d not in m["days"]:
                continue
            ms = m["days"][d]
            day_tmax_meds.append(sorted(x["tmax"] for x in ms)[len(ms) // 2])
            day_tmin_meds.append(sorted(x["tmin"] for x in ms)[len(ms) // 2])
            day_prec_meds.append(sum(x["prec"] for x in ms) / len(ms))
            mslp_vals = [x["mslp"] for x in ms if x["mslp"] is not None]
            if mslp_vals:
                day_mslp_meds.append(sum(mslp_vals) / len(mslp_vals))
        model_comparison.append({
            "id": m["id"],
            "name": m["name"],
            "short": m["short"],
            "members": m["member_count"],
            "days_covered": min(15, n_days_avail),
            "tmax_15d": round(sum(day_tmax_meds) / len(day_tmax_meds), 1),
            "tmin_15d": round(sum(day_tmin_meds) / len(day_tmin_meds), 1),
            "prec_15d_sum": round(sum(day_prec_meds), 1),
            "mslp_15d": round(sum(day_mslp_meds) / len(day_mslp_meds), 1) if day_mslp_meds else None,
        })

    # Calcola accordo tra modelli sui primi 15gg
    if len(model_comparison) >= 2:
        t_spread = max(x["tmax_15d"] for x in model_comparison) - min(x["tmax_15d"] for x in model_comparison)
        p_spread = max(x["prec_15d_sum"] for x in model_comparison) - min(x["prec_15d_sum"] for x in model_comparison)
        if t_spread <= 1.2 and p_spread <= 25:
            agreement = {"label": "Alto", "note": "Modelli ben allineati sui primi 15 giorni."}
        elif t_spread <= 2.4 and p_spread <= 50:
            agreement = {"label": "Discreto", "note": "Accordo buono sull'impianto, lievi differenze sulle piogge."}
        else:
            agreement = {"label": "Divergente", "note": "Scenari ancora divisi tra i modelli: seguire l'aggiornamento."}
    else:
        agreement = {"label": "Parziale", "note": "Dati disponibili da un solo modello."}

    # Sintesi NAO (settimana 1-2 vs settimana 3-4)
    nao_w12 = [d["nao"] for d in daily_rows[:15] if d["nao"] is not None]
    nao_w34 = [d["nao"] for d in daily_rows[15:] if d["nao"] is not None]
    nao_m12 = round(sum(nao_w12) / len(nao_w12), 2) if nao_w12 else None
    nao_m34 = round(sum(nao_w34) / len(nao_w34), 2) if nao_w34 else None

    def nao_interp(val):
        if val is None:
            return "Dato non disponibile"
        if val >= 0.6:
            return "NAO+ → Flusso atlantico alto, favorisce alta pressione sul Mediterraneo"
        if val <= -0.6:
            return "NAO− → Flusso atlantico basso, favorisce saccature e piogge sul Tirreno"
        return "NAO neutra → Scambi meridiani locali, alternanza di fasi"

    nao_summary = {
        "days_1_15": nao_m12,
        "days_16_30": nao_m34,
        "note_1_15": nao_interp(nao_m12),
        "note_16_30": nao_interp(nao_m34),
    }

    now_utc = datetime.now(timezone.utc)
    payload = {
        "meta": {
            "location": LOCATION_NAME,
            "region": REGION_NAME,
            "latitude": LAT,
            "longitude": LON,
            "generated_at_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "horizon_days": len(daily_rows),
            "total_members_15d": sum(m["member_count"] for m in loaded_models),
            "models_active": [m["name"] for m in loaded_models],
            "climatology_period": "1991-2020 (ERA5)",
        },
        "executive_summary": build_executive_summary(phases, nao_summary),
        "phases": phases,
        "daily": daily_rows,
        "model_comparison": model_comparison,
        "model_agreement": agreement,
        "nao": nao_summary,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nSalvato {OUT_PATH}!")
    print(f"Sintesi: {payload['executive_summary']}\n")
    for p in phases:
        print(
            f"  [{p['label']:12s}] {p['dominant_prob']:2d}% {p['dominant_short']:18s} | "
            f"{p['tmin']:2d}-{p['tmax']:2d}°C ({p['anom_tmean']:+.1f}°C) | "
            f"Pioggia {p['rain_prob_avg']:2d}% | {p['wind_dominant']:16s} | Affid.: {p['confidence_label']}"
        )


if __name__ == "__main__":
    main()
