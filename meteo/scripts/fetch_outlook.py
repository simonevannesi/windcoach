#!/usr/bin/env python3
"""
Motore meteorologico sub-stagionale (0-30 giorni) per la Costa Nord Toscana
(Versilia / Viareggio / Massa: 43.87N, 10.24E).

Funzionalità pro:
- Multi-Modello Ensemble (gg 1-15): ECMWF IFS (51m), ECMWF AIFS (51m), NOAA GEFS (31m), GEM (21m) = 154 membri.
- Estensione sub-stagionale (gg 16-30): NOAA GEFS (31m) + ECMWF SEAS5 (51m) = 82 membri.
- Correzione di bias costiero (MOS empirico) su GEFS e SEAS5 rispetto a ECMWF IFS 0.25° sui primi 15gg.
- Profilo in libera atmosfera a 850 hPa (~1500m) da ECMWF IFS + GEFS con stima quota neve Apuane.
- Indice NAO (dipolo Azzorre-Islanda) e climatologia locale 1991-2020 (ERA5).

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

LAT = 43.85
LON = 10.32
LOCATION_NAME = "Versilia / Viareggio / Massa"
REGION_NAME = "Costa Nord Toscana"

AZORES = (37.74, -25.67)
ICELAND = (64.15, -21.94)

MODELS = [
    {"id": "ecmwf_ifs025", "name": "ECMWF IFS", "short": "ECMWF", "days": 15, "weight": 0.35, "has_wind": True},
    {"id": "ecmwf_aifs025", "name": "ECMWF AIFS (AI)", "short": "AIFS", "days": 15, "weight": 0.25, "has_wind": False},
    {"id": "gfs_seamless", "name": "NOAA GEFS", "short": "GEFS", "days": 35, "weight": 0.25, "has_wind": True},
    {"id": "gem_global", "name": "GEM Canadese", "short": "GEM", "days": 16, "weight": 0.15, "has_wind": False},
]

MONTHS_IT = ["", "Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"]

REGIME_META = {
    "high_pressure": {"label": "Alta Pressione", "short": "Alta Pressione"},
    "atlantic_wet": {"label": "Flusso Atlantico / Piogge", "short": "Atlantico / Piogge"},
    "cold_ne": {"label": "Correnti da NE / Fresco", "short": "Grecale / Fresco"},
    "variable": {"label": "Variabile / Interlocutorio", "short": "Variabile"},
}


def fetch_json(url: str, timeout: int = 40):
    req = urllib.request.Request(url, headers={"User-Agent": "MeteoVersilia30d/2.0"})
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

    member_suffixes = sorted(
        k[len("temperature_2m_max"):]
        for k in daily.keys()
        if k == "temperature_2m_max" or k.startswith("temperature_2m_max_member")
    )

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


def fetch_seas5_ensemble():
    """Scarica ECMWF SEAS5 (51 membri, 45gg) dall'API Seasonal per verifica settimane 3-4."""
    print("  -> Scarico ECMWF SEAS5 stagionale (45gg, 51m)...")
    try:
        url = (
            f"https://seasonal-api.open-meteo.com/v1/seasonal"
            f"?latitude={LAT}&longitude={LON}"
            f"&daily=temperature_2m_max,temperature_2m_min,precipitation_sum"
            f"&forecast_days=45&timezone=Europe/Rome"
        )
        data = fetch_json(url)
        daily = data.get("daily", {})
        times = daily.get("time", [])
        suffixes = sorted(
            k[len("temperature_2m_max"):]
            for k in daily.keys()
            if k == "temperature_2m_max" or k.startswith("temperature_2m_max_member")
        )
        days = {}
        for i, d_str in enumerate(times):
            ms = []
            for suf in suffixes:
                tmax = daily.get(f"temperature_2m_max{suf}", [None] * len(times))[i]
                tmin = daily.get(f"temperature_2m_min{suf}", [None] * len(times))[i]
                prec = daily.get(f"precipitation_sum{suf}", [None] * len(times))[i]
                if tmax is None or tmin is None:
                    continue
                ms.append({
                    "tmax": float(tmax),
                    "tmin": float(tmin),
                    "tmean": 0.5 * (float(tmax) + float(tmin)),
                    "prec": float(prec) if prec is not None else 0.0,
                })
            if ms:
                days[d_str] = ms
        print(f"     OK SEAS5: {len(days)} giorni, {len(suffixes)} membri")
        return {"member_count": len(suffixes), "days": days}
    except Exception as e:
        print(f"     WARN SEAS5 fallito: {e}")
        return None


def fetch_t850_ensemble():
    """Scarica T850 hPa (~1500m) giornaliera (media 00/06/12/18 UTC) da ECMWF IFS (15gg) e GEFS (35gg)."""
    print("  -> Scarico profilo 850 hPa (ECMWF 15gg + GEFS 35gg)...")
    results = {}
    for mid, fdays, w in [("ecmwf_ifs025", 15, 0.65), ("gfs_seamless", 35, 0.35)]:
        try:
            url = (
                f"https://ensemble-api.open-meteo.com/v1/ensemble"
                f"?latitude={LAT}&longitude={LON}"
                f"&hourly=temperature_850hPa&models={mid}&forecast_days={fdays}&timezone=UTC"
            )
            hourly = fetch_json(url).get("hourly", {})
            times = hourly.get("time", [])
            suffixes = [
                k[len("temperature_850hPa"):]
                for k in hourly.keys()
                if k == "temperature_850hPa" or k.startswith("temperature_850hPa_member")
            ]
            # Campiona le ore 00, 06, 12, 18 per ogni data
            by_date_mem = {}
            for i, ts in enumerate(times):
                hh = ts[11:13]
                if hh not in ("00", "06", "12", "18"):
                    continue
                d_str = ts[:10]
                if d_str not in by_date_mem:
                    by_date_mem[d_str] = [[] for _ in suffixes]
                for s_idx, suf in enumerate(suffixes):
                    v = hourly.get(f"temperature_850hPa{suf}", [None] * len(times))[i]
                    if v is not None:
                        by_date_mem[d_str][s_idx].append(float(v))
            daily_vals = {}
            for d_str, mem_lists in by_date_mem.items():
                vals = [sum(lst) / len(lst) for lst in mem_lists if lst]
                if vals:
                    daily_vals[d_str] = vals
            results[mid] = {"weight": w, "days": daily_vals}
            print(f"     OK T850 {mid}: {len(daily_vals)} giorni, {len(suffixes)} membri")
        except Exception as e:
            print(f"     WARN T850 {mid} fallito: {e}")
    return results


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
            clim_dp = 16.5 + 4.5 * math.cos(2 * math.pi * (doy - 15) / 365.0)
            clim_sd = 9.0 + 2.5 * math.cos(2 * math.pi * (doy - 15) / 365.0)
            vals = []
            for suf in suffixes:
                pa = az.get(f"pressure_msl_mean{suf}", [None] * len(times))[i]
                pi = ic.get(f"pressure_msl_mean{suf}", [None] * len(times))[i]
                if pa is not None and pi is not None:
                    vals.append((pa - pi - clim_dp) / clim_sd)
            if vals:
                nao_by_date[d_str] = round(sum(vals) / len(vals), 2)
        print(f"     OK NAO: {len(nao_by_date)} giorni")
        return nao_by_date
    except Exception as e:
        print(f"     WARN NAO fallito: {e}")
        return {}


def compute_coastal_bias(ref_model: dict, target_days: dict, overlap_dates: list):
    """
    Calcola lo scarto sistematico medio (ECMWF IFS alta ris. - modello a griglia larga)
    sui giorni sovrapposti 1-15 per correggere il bias orografico delle Alpi Apuane su GEFS/SEAS5.
    """
    diffs_max, diffs_min = [], []
    for d in overlap_dates:
        if d not in ref_model["days"] or d not in target_days:
            continue
        r_list = ref_model["days"][d]
        t_list = target_days[d]
        r_max = sum(x["tmax"] for x in r_list) / len(r_list)
        r_min = sum(x["tmin"] for x in r_list) / len(r_list)
        t_max = sum(x["tmax"] for x in t_list) / len(t_list)
        t_min = sum(x["tmin"] for x in t_list) / len(t_list)
        diffs_max.append(r_max - t_max)
        diffs_min.append(r_min - t_min)
    if not diffs_max:
        return 0.0, 0.0
    b_max = max(-3.5, min(3.5, sum(diffs_max) / len(diffs_max)))
    b_min = max(-3.5, min(3.5, sum(diffs_min) / len(diffs_min)))
    return round(b_max, 2), round(b_min, 2)


def weighted_percentile(values_weights, p: float):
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
    prec = m["prec"]
    mslp = m["mslp"] if m["mslp"] is not None else 1015.0
    anom = m["tmean"] - clim_tmean
    wdir = m["wdir"]
    wspd = m["wspd"]

    is_southerly_west = (wdir is not None and 110 <= wdir <= 275)
    if prec >= 5.0 or (prec >= 2.0 and mslp < 1017.0) or (mslp <= 1011.0 and (prec >= 0.8 or is_southerly_west)):
        return "atlantic_wet"

    # Alta pressione forte e calma (anche con inversione termica notturna!)
    is_ne = (wdir is not None and (wdir >= 335 or wdir <= 85))
    is_windy_ne = is_ne and (wspd is not None and wspd >= 18.0)
    if (mslp >= 1021.0 and prec < 2.5 and not is_windy_ne) or (mslp >= 1024.0 and prec < 4.0 and not is_windy_ne):
        return "high_pressure"

    if is_windy_ne and anom <= -0.6 and prec < 2.5:
        return "cold_ne"
    if anom <= -2.5 and mslp < 1021.0 and prec < 3.0:
        return "cold_ne"

    if mslp >= 1018.5 and prec < 2.0:
        return "high_pressure"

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
    inten = "debole" if spd_p50 < 15 else ("moderato" if spd_p50 < 26 else "teso")
    return f"{sector} {inten}"


def sea_hint_from_wind(sector: str, spd_p50: float) -> str:
    if spd_p50 is None or spd_p50 < 13:
        return "Mare calmo / poco mosso"
    if any(k in sector for k in ("Libeccio", "Ponente", "Ostro", "Scirocco")):
        return "Mare mosso / molto mosso" if spd_p50 >= 28 else "Mare poco mosso / mosso"
    if "Maestrale" in sector:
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
    n = len(daily_rows)
    if n <= min_len:
        return [(0, n - 1)]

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
        var_sum = sum((feats[t][d] - means[d]) ** 2 for t in range(i, j + 1) for d in range(dim))
        return var_sum + 0.015 * ((length - 6.0) ** 2)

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

    segs = []
    cur = n
    for k in range(k_phases, 0, -1):
        prev = parent[k][cur]
        if prev == -1:
            step = n // k_phases
            return [(i * step, (n - 1 if i == k_phases - 1 else (i + 1) * step - 1)) for i in range(k_phases)]
        segs.append((prev, cur - 1))
        cur = prev
    segs.reverse()
    return segs


def build_phase_summary_text(dom_key: str, anom: float, rain_avg: int, wind_sec: str, lead_day: int) -> str:
    temp_phrase = (
        "temperature sopra media" if anom >= 1.2
        else "temperature sotto media" if anom <= -1.2
        else "temperature in linea con il periodo"
    )
    if dom_key == "high_pressure":
        if rain_avg <= 20:
            return f"Stabilità anticiclonica con tempo asciutto e {temp_phrase}."
        return f"Campo barico alto con schiarite prevalenti, {temp_phrase} e solo isolati disturbi."
    if dom_key == "atlantic_wet":
        return f"Passaggi perturbati tirrenici con piogge probabili e {temp_phrase}."
    if dom_key == "cold_ne":
        return f"Afflusso più fresco da NE ({wind_sec.split()[0]}), aria limpida e {temp_phrase}."
    return f"Fase di transizione con alternanza tra schiarite e veloci impulsi; {temp_phrase}."


def estimate_snow_level(t850_p50):
    """Stima quota neve indicativa sulle Alpi Apuane (m) da T850 hPa (~1500m)."""
    if t850_p50 is None or t850_p50 > 4.5:
        return None
    zero_term = 1500.0 + t850_p50 * 155.0
    snow = max(0.0, zero_term - 300.0)
    return int(round(snow / 50.0) * 50)


def main():
    print("=== Meteo Versilia 30gg v2 — Elaborazione Pro Ensemble ===")
    clim_data = json.loads(CLIM_PATH.read_text(encoding="utf-8"))["days"]

    loaded_models = []
    for m_cfg in MODELS:
        try:
            loaded_models.append(fetch_model_ensemble(m_cfg))
        except Exception as e:
            print(f"  WARN modello {m_cfg['id']} saltato: {e}")

    if not loaded_models:
        raise RuntimeError("Nessun modello ensemble scaricato!")

    seas5 = fetch_seas5_ensemble()
    t850_models = fetch_t850_ensemble()
    nao_by_date = fetch_nao_ensemble()

    gefs = next((m for m in loaded_models if m["id"] == "gfs_seamless"), loaded_models[0])
    ecmwf_ifs = next((m for m in loaded_models if m["id"] == "ecmwf_ifs025"), None)
    all_dates = sorted(gefs["days"].keys())[:30]
    first_15 = all_dates[:15]
    last_15 = all_dates[15:]

    # 1. Calcola e applica correzione bias costiero (MOS empirico) a GEFS e SEAS5 rispetto a ECMWF IFS
    gefs_bias_max, gefs_bias_min = (0.0, 0.0)
    seas5_bias_max, seas5_bias_min = (0.0, 0.0)
    if ecmwf_ifs is not None:
        gefs_bias_max, gefs_bias_min = compute_coastal_bias(ecmwf_ifs, gefs["days"], first_15)
        print(f"  -> Bias costiero GEFS vs ECMWF (gg 1-15): Tmax {gefs_bias_max:+.2f}°C, Tmin {gefs_bias_min:+.2f}°C")
        if seas5:
            seas5_bias_max, seas5_bias_min = compute_coastal_bias(ecmwf_ifs, seas5["days"], first_15)
            print(f"  -> Bias costiero SEAS5 vs ECMWF (gg 1-15): Tmax {seas5_bias_max:+.2f}°C, Tmin {seas5_bias_min:+.2f}°C")

    daily_rows = []
    for idx, d_str in enumerate(all_dates):
        dt = datetime.strptime(d_str, "%Y-%m-%d")
        mmdd = dt.strftime("%m-%d")
        clim = clim_data.get(mmdd, clim_data["01-01"])
        is_extended = idx >= 15

        avail_models = [m for m in loaded_models if d_str in m["days"] and len(m["days"][d_str]) > 0]
        total_model_w = sum(m["weight"] for m in avail_models)

        vw_tmax, vw_tmin, vw_tmean, vw_mslp, vw_prec, vw_wspd = [], [], [], [], [], []
        regime_w = {"high_pressure": 0.0, "atlantic_wet": 0.0, "cold_ne": 0.0, "variable": 0.0}
        rain1_w = 0.0
        rain10_w = 0.0
        wind_sectors = Counter()
        total_members = 0

        # Sui giorni 16-30 combina GEFS (65%) + ECMWF SEAS5 (35%) per temperature e pioggia!
        has_seas5_day = is_extended and seas5 is not None and d_str in seas5["days"]
        gefs_share = 0.65 if has_seas5_day else 1.0
        seas5_share = 0.35 if has_seas5_day else 0.0

        for m in avail_models:
            m_list = m["days"][d_str]
            n_mem = len(m_list)
            total_members += n_mem
            base_w = (m["weight"] / total_model_w)
            w_temp_rain = (base_w * gefs_share if is_extended else base_w) / n_mem
            w_syn = base_w / n_mem

            apply_gefs_bias = is_extended and m["id"] == "gfs_seamless"
            b_max = gefs_bias_max if apply_gefs_bias else 0.0
            b_min = gefs_bias_min if apply_gefs_bias else 0.0

            for mem in m_list:
                tmax_c = mem["tmax"] + b_max
                tmin_c = mem["tmin"] + b_min
                tmean_c = 0.5 * (tmax_c + tmin_c)

                vw_tmax.append((tmax_c, w_temp_rain))
                vw_tmin.append((tmin_c, w_temp_rain))
                vw_tmean.append((tmean_c, w_temp_rain))
                vw_prec.append((mem["prec"], w_temp_rain))
                if mem["mslp"] is not None:
                    vw_mslp.append((mem["mslp"], w_syn))
                if mem["wspd"] is not None:
                    vw_wspd.append((mem["wspd"], w_syn))
                    wind_sectors[wind_sector_versilia(mem["wdir"], mem["wspd"])] += w_syn

                mem_corr = {**mem, "tmax": tmax_c, "tmin": tmin_c, "tmean": tmean_c}
                regime_w[classify_member_regime(mem_corr, clim["tmean"])] += w_syn
                if mem["prec"] >= 1.0:
                    rain1_w += w_temp_rain
                if mem["prec"] >= 10.0:
                    rain10_w += w_temp_rain

        if has_seas5_day:
            s_list = seas5["days"][d_str]
            total_members += len(s_list)
            w_s = seas5_share / len(s_list)
            for sm in s_list:
                tmax_s = sm["tmax"] + seas5_bias_max
                tmin_s = sm["tmin"] + seas5_bias_min
                vw_tmax.append((tmax_s, w_s))
                vw_tmin.append((tmin_s, w_s))
                vw_tmean.append((0.5 * (tmax_s + tmin_s), w_s))
                vw_prec.append((sm["prec"], w_s))
                if sm["prec"] >= 1.0:
                    rain1_w += w_s
                if sm["prec"] >= 10.0:
                    rain10_w += w_s

        # T850 hPa giornaliera (ECMWF 65% + GEFS 35% su gg 1-15; GEFS 100% su gg 16-30)
        vw_t850 = []
        avail_850 = [v for v in t850_models.values() if d_str in v["days"]]
        tot_w850 = sum(v["weight"] for v in avail_850)
        for v in avail_850:
            vals = v["days"][d_str]
            w_each = (v["weight"] / tot_w850) / len(vals)
            for val in vals:
                vw_t850.append((val, w_each))
        t850_p10 = weighted_percentile(vw_t850, 10)
        t850_p50 = weighted_percentile(vw_t850, 50)
        t850_p90 = weighted_percentile(vw_t850, 90)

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
        wspd_p50 = weighted_percentile(vw_wspd, 50)

        reg_pct = {k: int(round(v * 100)) for k, v in regime_w.items()}
        diff = 100 - sum(reg_pct.values())
        if diff != 0:
            reg_pct[max(reg_pct, key=reg_pct.get)] += diff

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

        daily_rows.append({
            "date": d_str,
            "day_index": idx + 1,
            "label": f"{dt.day} {MONTHS_IT[dt.month]}",
            "models_count": len(avail_models) + (1 if has_seas5_day else 0),
            "members_count": total_members,
            "tmax_p10": round(tmax_p10, 1),
            "tmax_p50": round(tmax_p50, 1),
            "tmax_p90": round(tmax_p90, 1),
            "tmin_p10": round(tmin_p10, 1),
            "tmin_p50": round(tmin_p50, 1),
            "tmin_p90": round(tmin_p90, 1),
            "tmean_p50": round(tmean_p50, 1),
            "t850_p10": round(t850_p10, 1) if t850_p10 is not None else None,
            "t850_p50": round(t850_p50, 1) if t850_p50 is not None else None,
            "t850_p90": round(t850_p90, 1) if t850_p90 is not None else None,
            "snow_level_m": estimate_snow_level(t850_p50),
            "clim_tmax": clim["tmax"],
            "clim_tmin": clim["tmin"],
            "clim_tmean": clim["tmean"],
            "anom_tmean": round(tmean_p50 - clim["tmean"], 1),
            "mslp_p50": round(mslp_p50, 1),
            "rain_prob_1mm": int(round(rain1_w * 100)),
            "rain_prob_10mm": int(round(rain10_w * 100)),
            "prec_p50": round(prec_p50, 1),
            "wind_sector": dom_wind,
            "wind_max_p50": round(wspd_p50, 1) if wspd_p50 is not None else None,
            "regimes": reg_pct,
            "confidence": conf_score,
            "nao": nao_by_date.get(d_str),
        })

    # Segmentazione in 5 fasi sinottiche
    segments = segment_phases(daily_rows, k_phases=5, min_len=4, max_len=8)
    phases = []
    for p_idx, (s_i, e_i) in enumerate(segments):
        chunk = daily_rows[s_i: e_i + 1]
        n_d = len(chunk)
        reg_avg = {k: int(round(sum(d["regimes"][k] for d in chunk) / n_d)) for k in REGIME_META.keys()}
        diff = 100 - sum(reg_avg.values())
        if diff != 0:
            reg_avg[max(reg_avg, key=reg_avg.get)] += diff

        sorted_regs = sorted(reg_avg.items(), key=lambda x: x[1], reverse=True)
        dom_key, dom_prob = sorted_regs[0]

        tmin_avg = round(sum(d["tmin_p50"] for d in chunk) / n_d)
        tmax_avg = round(sum(d["tmax_p50"] for d in chunk) / n_d)
        anom_avg = round(sum(d["anom_tmean"] for d in chunk) / n_d, 1)
        rain_avg = int(round(sum(d["rain_prob_1mm"] for d in chunk) / n_d))
        mslp_avg = round(sum(d["mslp_p50"] for d in chunk) / n_d, 1)
        conf_avg = int(round(sum(d["confidence"] for d in chunk) / n_d))
        conf_label = "Alta" if conf_avg >= 62 else ("Media" if conf_avg >= 38 else "Tendenza")

        t850_vals = [d["t850_p50"] for d in chunk if d["t850_p50"] is not None]
        t850_avg = round(sum(t850_vals) / len(t850_vals), 1) if t850_vals else None

        wind_counts = Counter(d["wind_sector"] for d in chunk)
        dom_wind_raw = wind_counts.most_common(1)[0][0]
        wspds = [d["wind_max_p50"] for d in chunk if d["wind_max_p50"] is not None]
        wspd_avg = round(sum(wspds) / len(wspds), 1) if wspds else None
        dom_wind = format_wind_with_intensity(dom_wind_raw, wspd_avg)

        phases.append({
            "id": p_idx + 1,
            "start_date": chunk[0]["date"],
            "end_date": chunk[-1]["date"],
            "start_index": s_i,
            "end_index": e_i,
            "days_count": n_d,
            "label": format_date_range_it(chunk[0]["date"], chunk[-1]["date"]),
            "dominant_regime": dom_key,
            "dominant_short": REGIME_META[dom_key]["short"],
            "dominant_prob": dom_prob,
            "regime_probs": reg_avg,
            "tmin": tmin_avg,
            "tmax": tmax_avg,
            "t850_avg": t850_avg,
            "snow_level_m": estimate_snow_level(t850_avg),
            "anom_tmean": anom_avg,
            "rain_prob_avg": rain_avg,
            "mslp_avg": mslp_avg,
            "wind_dominant": dom_wind,
            "sea_hint": sea_hint_from_wind(dom_wind_raw, wspd_avg),
            "confidence_label": conf_label,
            "source_scope": "4 Modelli (154m)" if e_i < 15 else ("Misto → 82m" if s_i < 15 else "GEFS + SEAS5 (82m)"),
            "summary": build_phase_summary_text(dom_key, anom_avg, rain_avg, dom_wind, s_i + 1),
        })

    # Confronto modelli giorni 1-15
    model_comparison = []
    for m in loaded_models:
        day_tmax, day_tmin, day_prec, day_mslp = [], [], [], []
        for d in first_15:
            if d not in m["days"]:
                continue
            ms = m["days"][d]
            day_tmax.append(sorted(x["tmax"] for x in ms)[len(ms) // 2])
            day_tmin.append(sorted(x["tmin"] for x in ms)[len(ms) // 2])
            day_prec.append(sum(x["prec"] for x in ms) / len(ms))
            mv = [x["mslp"] for x in ms if x["mslp"] is not None]
            if mv:
                day_mslp.append(sum(mv) / len(mv))
        if day_tmax:
            model_comparison.append({
                "short": m["short"],
                "name": m["name"],
                "members": m["member_count"],
                "tmax_15d": round(sum(day_tmax) / len(day_tmax), 1),
                "tmin_15d": round(sum(day_tmin) / len(day_tmin), 1),
                "prec_15d_sum": round(sum(day_prec), 1),
                "mslp_15d": round(sum(day_mslp) / len(day_mslp), 1) if day_mslp else None,
            })

    t_spread = max(x["tmax_15d"] for x in model_comparison) - min(x["tmax_15d"] for x in model_comparison)
    p_spread = max(x["prec_15d_sum"] for x in model_comparison) - min(x["prec_15d_sum"] for x in model_comparison)
    agr_label = "Alto" if (t_spread <= 1.2 and p_spread <= 25) else ("Discreto" if (t_spread <= 2.4 and p_spread <= 50) else "Divergente")

    # Conferma settimane 3-4 (GEFS bias-corrected vs ECMWF SEAS5 bias-corrected)
    ext_comp = []
    for label_m, m_days, bmax, bmin, n_mem in [
        ("NOAA GEFS", gefs["days"], gefs_bias_max, gefs_bias_min, gefs["member_count"]),
        ("ECMWF SEAS5", seas5["days"] if seas5 else {}, seas5_bias_max, seas5_bias_min, seas5["member_count"] if seas5 else 0),
    ]:
        anoms, rain_probs, tmaxs, tmins = [], [], [], []
        for d in last_15:
            if d not in m_days:
                continue
            clim = clim_data.get(d[5:], clim_data["01-01"])
            ms = m_days[d]
            tm_max = sum(x["tmax"] + bmax for x in ms) / len(ms)
            tm_min = sum(x["tmin"] + bmin for x in ms) / len(ms)
            tmaxs.append(tm_max)
            tmins.append(tm_min)
            anoms.append(0.5 * (tm_max + tm_min) - clim["tmean"])
            rain_probs.append(100.0 * sum(1 for x in ms if x["prec"] >= 1.0) / len(ms))
        if tmaxs:
            ext_comp.append({
                "name": label_m,
                "members": n_mem,
                "tmin_16_30": round(sum(tmins) / len(tmins), 1),
                "tmax_16_30": round(sum(tmaxs) / len(tmaxs), 1),
                "anom_16_30": round(sum(anoms) / len(anoms), 1),
                "rain_prob_16_30": int(round(sum(rain_probs) / len(rain_probs))),
            })

    ext_agree = "Parziale"
    if len(ext_comp) == 2:
        da = abs(ext_comp[0]["anom_16_30"] - ext_comp[1]["anom_16_30"])
        dr = abs(ext_comp[0]["rain_prob_16_30"] - ext_comp[1]["rain_prob_16_30"])
        ext_agree = "Concordi" if (da <= 1.2 and dr <= 15) else ("Parziale" if da <= 2.2 else "Divergenti")

    nao_w12 = [d["nao"] for d in daily_rows[:15] if d["nao"] is not None]
    nao_w34 = [d["nao"] for d in daily_rows[15:] if d["nao"] is not None]

    payload = {
        "meta": {
            "location": LOCATION_NAME,
            "region": REGION_NAME,
            "latitude": LAT,
            "longitude": LON,
            "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "total_members_15d": sum(m["member_count"] for m in loaded_models),
            "total_members_30d": gefs["member_count"] + (seas5["member_count"] if seas5 else 0),
            "models_active": [m["name"] for m in loaded_models] + (["ECMWF SEAS5"] if seas5 else []),
            "gefs_bias_correction": {"tmax": gefs_bias_max, "tmin": gefs_bias_min},
        },
        "phases": phases,
        "daily": daily_rows,
        "model_comparison": model_comparison,
        "model_agreement": {"label": agr_label},
        "extended_comparison": {"agreement": ext_agree, "models": ext_comp},
        "nao": {
            "days_1_15": round(sum(nao_w12) / len(nao_w12), 2) if nao_w12 else None,
            "days_16_30": round(sum(nao_w34) / len(nao_w34), 2) if nao_w34 else None,
        },
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nSalvato {OUT_PATH}!")
    for p in phases:
        snow_s = f" | Neve ~{p['snow_level_m']}m" if p["snow_level_m"] is not None else ""
        print(
            f"  [{p['label']:11s}] {p['dominant_prob']:2d}% {p['dominant_short']:18s} | "
            f"{p['tmin']:2d}-{p['tmax']:2d}°C ({p['anom_tmean']:+.1f}°C) | "
            f"T850 {p['t850_avg']:+4.1f}°{snow_s} | Pioggia {p['rain_prob_avg']:2d}%"
        )
    print("\nConferma Settimane 3-4 (gg 16-30):", ext_agree, ext_comp)


if __name__ == "__main__":
    main()
