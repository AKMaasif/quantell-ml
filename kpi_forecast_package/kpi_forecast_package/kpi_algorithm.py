"""
Per-cell KPI forecasting algorithm with a nightly feedback loop.

One CellAlgorithm object = one cell. It works for any cell (2G, 4G, any sector):
it reads whatever KPI columns the cell's file has.

Nightly use:
    algo.run_night(new_day)   # new_day = the cell's real 24 hours (DataFrame, DateTime index)
"""
import numpy as np
import pandas as pd

try:
    from lightgbm import LGBMRegressor
    def make_model(kind="main"):
        s = {"main": dict(objective="l1"),
             "low":  dict(objective="quantile", alpha=0.1),
             "high": dict(objective="quantile", alpha=0.9)}[kind]
        return LGBMRegressor(n_estimators=400, learning_rate=0.03, num_leaves=31,
                             min_child_samples=40, subsample=0.8, subsample_freq=1,
                             colsample_bytree=0.8, verbose=-1, **s)
except ImportError:                      # same method, scikit-learn version
    from sklearn.ensemble import HistGradientBoostingRegressor
    def make_model(kind="main"):
        s = {"main": dict(loss="absolute_error"),
             "low":  dict(loss="quantile", quantile=0.1),
             "high": dict(loss="quantile", quantile=0.9)}[kind]
        return HistGradientBoostingRegressor(max_iter=400, learning_rate=0.03,
                                             min_samples_leaf=40, **s)

FEATURES = ["hour", "dayofweek", "weekend", "month", "days_ahead",
            "last_week", "slot_med_4w", "slot_med_8w", "slot_med_12w",
            "slot_q10_8w", "slot_q90_8w", "slot_trend",
            "mean_7d", "mean_28d", "trend_7_vs_28"]

# how much of the recent bias to add, by days ahead (1..7)
BIAS_WEIGHT = {1: 1.0, 2: 0.7, 3: 0.5, 4: 0.3, 5: 0.2, 6: 0.15, 7: 0.1}


def build_features(series, horizon_days=7):
    """Each row = (forecast night, future hour). Anomaly hours are NaN and are simply skipped."""
    s = series.astype(float)
    lags = pd.concat({k: s.shift(168 * k) for k in range(1, 13)}, axis=1)
    base = pd.DataFrame(index=s.index)
    base["hour"] = s.index.hour
    base["dayofweek"] = s.index.dayofweek
    base["weekend"] = (s.index.dayofweek >= 5).astype(int)
    base["month"] = s.index.month
    base["last_week"] = lags[1]
    base["slot_med_4w"] = lags[[1, 2, 3, 4]].median(axis=1)
    base["slot_med_8w"] = lags[list(range(1, 9))].median(axis=1)
    base["slot_med_12w"] = lags[list(range(1, 13))].median(axis=1)
    base["slot_q10_8w"] = lags[list(range(1, 9))].quantile(0.1, axis=1)
    base["slot_q90_8w"] = lags[list(range(1, 9))].quantile(0.9, axis=1)
    base["slot_trend"] = lags[[1, 2]].mean(axis=1) - lags[[5, 6, 7, 8]].mean(axis=1)

    daily = s.resample("D").mean()
    level = pd.DataFrame({"mean_7d": daily.rolling(7, min_periods=4).mean(),
                          "mean_28d": daily.rolling(28, min_periods=14).mean()})
    level["trend_7_vs_28"] = level["mean_7d"] - level["mean_28d"]
    level.index = level.index + pd.Timedelta(days=1)

    rows = []
    for d in range(1, horizon_days + 1):
        part = base.copy()
        part["days_ahead"] = d
        night = part.index.normalize() - pd.Timedelta(days=d - 1)
        part[["mean_7d", "mean_28d", "trend_7_vs_28"]] = level.reindex(night).values
        part["forecast_night"] = night
        part["target"] = s
        rows.append(part)
    table = pd.concat(rows)
    table = table.dropna(subset=["slot_med_4w", "mean_28d"])
    table["gap"] = table["target"] - table["slot_med_4w"]
    return table


class CellAlgorithm:
    def __init__(self, cell_id, history):
        self.cell_id = cell_id
        self.history = history.sort_index().astype(float)           # all real values
        self.anomaly = pd.DataFrame(False, index=self.history.index,
                                    columns=self.history.columns)  # True = flagged hour
        self.kpis = list(self.history.columns)
        self.models = {}            # kpi -> {"main","low","high"} or None (constant KPI)
        self.band_scale = {k: 1.0 for k in self.kpis}
        self.forecast_log = []      # every forecast ever made
        self.error_log = pd.DataFrame()
        self.events = []            # what happened each night (retrains, new normals, ...)
        self.err_scale = {k: 0.0 for k in self.kpis}   # typical size of a normal miss
        self.last_retrain_night = 0
        self.bias_on = {k: False for k in self.kpis}    # switched on only when it proves it helps
        self.nights = 0

    # ---------- helpers ----------
    def clean(self, kpi):
        """History with anomaly hours removed (NaN): what the forecast model learns from."""
        return self.history[kpi].where(~self.anomaly[kpi])

    @staticmethod
    def is_constant(series):
        return series.nunique() <= 3 or series.std() < 1e-6

    def _train_kpi(self, kpi, until=None):
        s = self.clean(kpi)
        if self.is_constant(s.dropna()):
            return None
        table = build_features(s).dropna(subset=["target"])
        if until is not None:
            table = table[table.index < until]
        models = {}
        for kind in ["main", "low", "high"]:
            m = make_model(kind)
            m.fit(table[FEATURES], table["gap"])
            models[kind] = m
        return models

    # ---------- step: (re)train ----------
    def train(self):
        for kpi in self.kpis:
            self.models[kpi] = self._train_kpi(kpi)
            # starting estimate of a normal miss: model error on the last 4 weeks it trained on
            s = self.clean(kpi)
            t = build_features(s).dropna(subset=["target"])
            t = t[(t.index >= s.index.max() - pd.Timedelta(days=28)) & (t["days_ahead"] == 1)]
            m = self.models[kpi]
            pred = t["slot_med_4w"] + (m["main"].predict(t[FEATURES]) if m else 0)
            self.err_scale[kpi] = float((t["target"] - pred).abs().mean())

    # ---------- step: forecast the next 7 days ----------
    def forecast(self, night, days=7):
        night = pd.Timestamp(night).normalize()
        future = pd.date_range(night, periods=24 * days, freq="h")
        out = []
        for kpi in self.kpis:
            s = self.clean(kpi)
            s = s[s.index >= night - pd.Timedelta(days=100)]       # enough history for features
            s = s[s.index < night].reindex(s[s.index < night].index.union(future))
            table = build_features(s, days)
            rows = table[(table["forecast_night"] == night) & table.index.isin(future)].copy()
            usual = rows["slot_med_4w"]
            m = self.models.get(kpi)
            if m is None:
                rows["pred"], rows["low"], rows["high"] = usual, rows["slot_q10_8w"], rows["slot_q90_8w"]
            else:
                rows["pred"] = usual + m["main"].predict(rows[FEATURES])
                rows["low"] = usual + m["low"].predict(rows[FEATURES])
                rows["high"] = usual + m["high"].predict(rows[FEATURES])
            rows["raw_pred"] = rows["pred"]          # forecast before bias correction
            # bias correction from recent mistakes, faded by days ahead.
            # It is always calculated (so we can test it), but only USED when it has proved it helps.
            bias = self._recent_bias(kpi, night) if m is not None else pd.Series(dtype=float)
            rows["bias"] = rows["days_ahead"].map(BIAS_WEIGHT) * rows["hour"].map(bias).fillna(0)
            if self.bias_on[kpi]:
                for col in ["pred", "low", "high"]:
                    rows[col] = rows[col] + rows["bias"]
            # band calibration: widen / narrow around the forecast
            sc = self.band_scale[kpi]
            rows["low"] = rows["pred"] - sc * (rows["pred"] - rows["low"]).clip(lower=0)
            rows["high"] = rows["pred"] + sc * (rows["high"] - rows["pred"]).clip(lower=0)
            rows["kpi"] = kpi
            rows["forecast_made_on"] = night
            out.append(rows[["kpi", "forecast_made_on", "days_ahead", "hour", "raw_pred", "bias", "pred", "low", "high"]])
        fc = pd.concat(out)
        fc.index.name = "DateTime"
        self.forecast_log.append(fc)
        return fc

    def _recent_bias(self, kpi, night, days=14):
        """Typical (median) error per hour of day over the last 14 days (1-day-ahead, clean hours).
        The median ignores one-off spikes, so only a REPEATED over/under-forecast becomes a bias."""
        e = self.error_log
        if e.empty:
            return pd.Series(dtype=float)
        e = e[(e["kpi"] == kpi) & (e["days_ahead"] == 1) & (~e["anomaly"])
              & (e.index >= night - pd.Timedelta(days=days))]
        if e.empty:
            return pd.Series(dtype=float)
        err = e["actual"] - e["raw_pred"]
        return err.groupby(e["hour"]).median()

    # ---------- the nightly loop ----------
    def run_night(self, new_day):
        new_day = new_day.sort_index().astype(float)
        new_day = new_day[~new_day.index.isin(self.history.index)]     # skip duplicates
        if new_day.empty:
            return None
        day = new_day.index[0].normalize()

        # 1. COMPARE: real vs every earlier forecast of these hours
        logs = pd.concat(self.forecast_log) if self.forecast_log else pd.DataFrame()
        rows = []
        if not logs.empty:
            hit = logs[logs.index.isin(new_day.index)]
            for kpi in self.kpis:
                h = hit[hit["kpi"] == kpi].copy()
                if h.empty:
                    continue
                h["actual"] = new_day[kpi].reindex(h.index).values
                rows.append(h)
        comp = pd.concat(rows) if rows else pd.DataFrame()

        # 2. FILTER: far outside the band = anomaly (judged on the latest, 1-day-ahead forecast)
        flags = pd.DataFrame(False, index=new_day.index, columns=self.kpis)
        if not comp.empty:
            comp["error"] = comp["actual"] - comp["pred"]
            scale = comp["kpi"].map(self.err_scale)
            tol = np.maximum(comp["high"] - comp["low"], 3 * scale).clip(lower=1e-6)
            far = (comp["actual"] < comp["low"] - tol) | (comp["actual"] > comp["high"] + tol)
            comp["inside_band"] = (comp["actual"] >= comp["low"]) & (comp["actual"] <= comp["high"])
            comp["anomaly"] = far
            latest = comp[comp["days_ahead"] == 1]
            for kpi in self.kpis:
                f = latest[(latest["kpi"] == kpi) & latest["anomaly"]].index
                flags.loc[flags.index.isin(f), kpi] = True
            self.error_log = pd.concat([self.error_log, comp])

        # 3. APPEND: add the new day; anomaly hours are kept but flagged
        self.history = pd.concat([self.history, new_day[self.kpis]])
        self.anomaly = pd.concat([self.anomaly, flags])

        # recurring rule: same hour flagged 3 days in a row -> a new normal, accept it
        retrain = set()
        last3 = self.anomaly[self.anomaly.index >= day - pd.Timedelta(days=2)]
        for kpi in self.kpis:
            per_hour = last3[kpi].groupby(last3.index.hour).sum()
            for hr in per_hour[per_hour >= 3].index:
                mask = (self.anomaly.index >= day - pd.Timedelta(days=2)) & (self.anomaly.index.hour == hr)
                self.anomaly.loc[mask, kpi] = False
                self.events.append((day, kpi, f"hour {hr} abnormal 3 days in a row -> accepted as new normal"))
                retrain.add(kpi)

        # 4/5. CHECK: band coverage and drift
        if not self.error_log.empty:
            recent = self.error_log[(self.error_log["days_ahead"] == 1) &
                                    (self.error_log.index >= day - pd.Timedelta(days=13))]
            for kpi in self.kpis:
                r = recent[recent["kpi"] == kpi]
                if len(r) < 24 * 7 or self.models.get(kpi) is None:
                    continue
                clean28 = self.error_log[(self.error_log["kpi"] == kpi) & (self.error_log["days_ahead"] == 1)
                                         & (~self.error_log["anomaly"])
                                         & (self.error_log.index >= day - pd.Timedelta(days=27))]
                self.err_scale[kpi] = float(clean28["error"].abs().mean())
                # does bias correction help? compare the last 14 days with and without it
                mae_raw = (r["actual"] - r["raw_pred"]).abs().mean()
                mae_fix = (r["actual"] - (r["raw_pred"] + r["bias"])).abs().mean()
                was_on = self.bias_on[kpi]
                self.bias_on[kpi] = bool(mae_fix < 0.98 * mae_raw)
                if self.bias_on[kpi] != was_on:
                    self.events.append((day, kpi, f"bias correction {'ON' if self.bias_on[kpi] else 'OFF'} "
                                                  f"(MAE {mae_fix:.3f} with vs {mae_raw:.3f} without)"))
                cov = r["inside_band"].mean()
                if cov < 0.75:
                    self.band_scale[kpi] = min(self.band_scale[kpi] * 1.05, 3.0)
                elif cov > 0.85:
                    self.band_scale[kpi] = max(self.band_scale[kpi] / 1.05, 0.5)
                # drift: last 3 days clearly worse than the 4 weeks before
                daily_mae = (r["error"].abs()).groupby(r.index.normalize()).mean()
                older = self.error_log[(self.error_log["kpi"] == kpi) & (self.error_log["days_ahead"] == 1)]
                ref = older["error"].abs().groupby(older.index.normalize()).mean().iloc[-31:-3].median()
                if len(daily_mae) >= 3 and ref > 0 and (daily_mae.iloc[-3:] > 1.3 * ref).all():
                    self.events.append((day, kpi, "errors drifting up -> retrain"))
                    retrain.add(kpi)

        self.nights += 1
        if self.nights % 7 == 0:                                         # weekly: every KPI
            self.retrain_champion_challenger(day + pd.Timedelta(days=1))
            self.last_retrain_night = self.nights
        elif retrain and self.nights - self.last_retrain_night >= 3:     # early: only KPIs that need it
            self.retrain_champion_challenger(day + pd.Timedelta(days=1), kpis=retrain)
            self.last_retrain_night = self.nights

        # 6. FORECAST the next 7 days
        return self.forecast(day + pd.Timedelta(days=1))

    def retrain_champion_challenger(self, now, kpis=None):
        """Challenger = trained without the last 7 days; it replaces the champion only if it
        does better on those 7 days (which neither model has trained on)."""
        cut = now - pd.Timedelta(days=7)
        for kpi in (kpis or self.kpis):
            champ = self.models.get(kpi)
            chall = self._train_kpi(kpi, until=cut)
            if champ is None or chall is None:
                self.models[kpi] = chall if champ is None else champ
                continue
            table = build_features(self.clean(kpi)).dropna(subset=["target"])
            test = table[(table["forecast_night"] >= cut) & (table.index >= cut) & (table.index < now)]
            if test.empty:
                continue
            u = test["slot_med_4w"]
            mae_champ = (test["target"] - (u + champ["main"].predict(test[FEATURES]))).abs().mean()
            mae_chall = (test["target"] - (u + chall["main"].predict(test[FEATURES]))).abs().mean()
            if mae_chall <= mae_champ:
                self.models[kpi] = chall
                self.bias_on[kpi] = False          # the new model has already learned the recent change
                self.events.append((now, kpi, f"retrained: new model kept ({mae_chall:.3f} vs {mae_champ:.3f})"))
            else:
                self.events.append((now, kpi, f"retrained: old model kept ({mae_champ:.3f} vs {mae_chall:.3f})"))
