"""Run the search and write results.json. Usage: python run.py"""
import json, pickle, time
import numpy as np
from sim import *

TIPS = 0.02
rs, rb, dates = load_returns()
t0 = time.time()
S_tr, B_tr = bootstrap(rs, rb, 4000, 60, seed=1)
res = search(S_tr, B_tr, TIPS, glide_grid(0.1))
print(f"searched {len(res)} combos in {time.time()-t0:.0f}s")
pickle.dump(res, open("data/search.pkl", "wb"))

S_te, B_te = bootstrap(rs, rb, 20000, 60, seed=2)
S_hc, B_hc = bootstrap(rs, rb, 20000, 60, seed=3, stock_haircut=0.02, bond_haircut=0.005)
S_hi, B_hi = historical(rs, rb)
out = {}
for metric in ["p5_pathmin", "p5_month"]:
    best = {}
    for r in res:
        k = (r.strategy, r.frac)
        if k not in best or r.m[metric] > best[k].m[metric]:
            best[k] = r
    rows = []
    print(f"\n=== objective: {metric} ===")
    for (strat, f), r in sorted(best.items()):
        row = dict(strategy=strat, frac=f, param=r.param, e0=r.e0, e1=r.e1, train=r.m,
                   test=evaluate(S_te, B_te, r, TIPS),
                   haircut=evaluate(S_hc, B_hc, r, TIPS),
                   historical=evaluate(S_hi, B_hi, r, TIPS))
        rows.append(row)
        t, h, hi = row["test"], row["haircut"], row["historical"]
        print(f"{strat:16s} L={f:.2f} p={r.param:+.4f} eq {r.e0:.1f}->{r.e1:.1f} | "
              f"floor t/hc/hist={t['p5_pathmin']:5.0f}/{h['p5_pathmin']:5.0f}/{hi['p5_pathmin']:5.0f} "
              f"p5mo={t['p5_month']:5.0f}/{h['p5_month']:5.0f}/{hi['p5_month']:5.0f} "
              f"med={t['median_month']:5.0f} fail={t['p_depleted']:.3f}")
    out[metric] = rows
json.dump({"tips": TIPS, **out}, open("results.json", "w"), indent=1)
