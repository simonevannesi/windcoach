#!/usr/bin/env python3
"""
Genera la climatologia 1991-2020 (ERA5 via Open-Meteo Archive API)
per la Costa Nord Toscana (Versilia / Viareggio / Massa: 43.87N, 10.24E).
Viene eseguito una sola volta e salvato in data/climatology.json.
"""

import json
import math
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

LAT = 43.85
LON = 10.32
START_DATE = "1991-01-01"
END_DATE = "2020-12-31"

OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "climatology.json"


def fetch_era5():
    url = (
        f"https://archive-api.open-meteo.com/v1/archive"
        f"?latitude={LAT}&longitude={LON}"
        f"&start_date={START_DATE}&end_date={END_DATE}"
        f"&daily=temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum"
        f"&timezone=Europe/Rome"
    )
    print(f"Scarico ERA5 1991-2020 per ({LAT}, {LON})...")
    req = urllib.request.Request(url, headers={"User-Agent": "MeteoVersilia30d/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8"))


def build_climatology():
    raw = fetch_era5()
    daily = raw["daily"]
    times = daily["time"]
    tmaxs = daily["temperature_2m_max"]
    tmins = daily["temperature_2m_min"]
    tmeans = daily["temperature_2m_mean"]
    precs = daily["precipitation_sum"]

    by_doy = defaultdict(lambda: {"tmax": [], "tmin": [], "tmean": [], "rain1": [], "prec": []})

    for i, t_str in enumerate(times):
        dt = datetime.strptime(t_str, "%Y-%m-%d")
        # Mappa 29 feb su 28 feb per semplicità
        if dt.month == 2 and dt.day == 29:
            key = "02-28"
        else:
            key = dt.strftime("%m-%d")
        if tmaxs[i] is not None and tmins[i] is not None and tmeans[i] is not None:
            by_doy[key]["tmax"].append(tmaxs[i])
            by_doy[key]["tmin"].append(tmins[i])
            by_doy[key]["tmean"].append(tmeans[i])
        if precs[i] is not None:
            by_doy[key]["rain1"].append(1.0 if precs[i] >= 1.0 else 0.0)
            by_doy[key]["prec"].append(precs[i])

    # Ordina i 365 giorni di un anno non bisestile (2021)
    base = datetime(2021, 1, 1)
    days_365 = [(base + timedelta(days=i)).strftime("%m-%d") for i in range(365)]

    # Smoothing circolare +/- 7 giorni per ottenere una curva climatica pulita
    window = 7
    clim = {}
    for idx, key in enumerate(days_365):
        vals_tmax, vals_tmin, vals_tmean, vals_rain1, vals_prec = [], [], [], [], []
        for offset in range(-window, window + 1):
            k = days_365[(idx + offset) % 365]
            vals_tmax.extend(by_doy[k]["tmax"])
            vals_tmin.extend(by_doy[k]["tmin"])
            vals_tmean.extend(by_doy[k]["tmean"])
            vals_rain1.extend(by_doy[k]["rain1"])
            vals_prec.extend(by_doy[k]["prec"])
        clim[key] = {
            "tmax": round(sum(vals_tmax) / len(vals_tmax), 1),
            "tmin": round(sum(vals_tmin) / len(vals_tmin), 1),
            "tmean": round(sum(vals_tmean) / len(vals_tmean), 1),
            "rain_prob": round(100.0 * sum(vals_rain1) / len(vals_rain1), 0),
            "prec_mean": round(sum(vals_prec) / len(vals_prec), 2),
        }

    # Aggiungi 29 feb uguale al 28 feb
    clim["02-29"] = clim["02-28"]

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "meta": {
            "location": "Costa Nord Toscana — Versilia / Viareggio / Massa",
            "latitude": LAT,
            "longitude": LON,
            "period": "1991-2020",
            "source": "ERA5 via Open-Meteo Archive API",
            "smoothing_days": 15,
        },
        "days": clim,
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Salvata climatologia 1991-2020 in {OUT_PATH} ({len(clim)} giorni).")
    print("Esempio 02-12:", clim["12-02"], "| 15-07:", clim["07-15"])


if __name__ == "__main__":
    build_climatology()
