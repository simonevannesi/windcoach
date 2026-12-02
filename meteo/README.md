# Outlook 30 Giorni · Versilia / Viareggio / Massa

Dashboard meteorologica probabilistica a 30 giorni mirata alla **Costa Nord Toscana** (`43.87°N, 10.24°E`).

## Metodologia
- **Giorni 1–15 (Multi-Modello, 154 membri)**: combina ECMWF IFS (51m), ECMWF AIFS AI (51m), NOAA GEFS (31m) e GEM Canadese (21m) via Open-Meteo Ensemble API.
- **Giorni 16–30 (Estensione sub-stagionale)**: NOAA GEFS (31m) confrontato con la climatologia locale **1991–2020 (ERA5)**.
- **Teleconnessione NAO**: dipolo di pressione Azzorre–Islanda dagli stessi ensemble GEFS.
- **Fasi sinottiche**: segmentazione automatica in 5 fasi omogenee con probabilità di regime, temperature min–max, scarto dalla media, probabilità di pioggia, vento/mare locale e indice di affidabilità basato sullo spread ensemble.

## Aggiornamento automatico
Il workflow [`.github/workflows/update-outlook.yml`](.github/workflows/update-outlook.yml) aggiorna `data/outlook.json` ogni **lunedì alle 06:00 UTC** (07:00 CET / 08:00 CEST) ed è avviabile manualmente dalla tab **Actions**.
