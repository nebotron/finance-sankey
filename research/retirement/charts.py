"""Render charts from results.json and data/search.pkl."""
import json, pickle
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sim import pmt, P0, M

R = json.load(open("results.json"))
res = pickle.load(open("data/search.pkl", "rb"))
TXT, TXT2, GRID = "#191919", "#666666", "#e6e6e6"
S1, S2, S3 = "#257de0", "#f47230", "#00b894"
plt.rcParams.update({"font.size": 10, "text.color": TXT, "axes.labelcolor": TXT2,
                     "xtick.color": TXT2, "ytick.color": TXT2, "axes.edgecolor": GRID})

# 1. frontier: floor (p5 of path minimum) vs median monthly, ladder fraction 0..1
fig, ax = plt.subplots(figsize=(7.5, 5), dpi=200)
lad = P0 * pmt(R["tips"], M)
rows = {(r["strategy"], r["frac"]): r for r in R["p5_pathmin"]}
for name, label, col in [("amortize", "Amortize (VPW-style)", S1),
                         ("guardrails", "Guardrails", S2), ("percent", "Fixed % of balance", S3)]:
    xs = [rows[(name, f)]["test"]["p5_pathmin"] for f in (0, .25, .5, .75)] + [lad]
    ys = [rows[(name, f)]["test"]["median_month"] for f in (0, .25, .5, .75)] + [lad]
    ax.plot(xs, ys, color=col, lw=2, marker="o", ms=7, mec="white", mew=2, label=label)
    ax.annotate("0% ladder", (xs[0], ys[0]), xytext=(6, 4), textcoords="offset points",
                fontsize=8, color=TXT2) if name == "amortize" else None
ax.annotate(f"100% TIPS ladder\n(2% real) ${lad:,.0f}", (lad, lad), xytext=(-150, 10),
            textcoords="offset points", fontsize=8, color=TXT2)
ax.set_xlabel("Income floor: p5 of lowest month ($/mo, real)")
ax.set_ylabel("Median month ($/mo, real)")
ax.set_title("Each step adds 25% of the portfolio to a TIPS ladder", loc="left", fontsize=11)
ax.grid(color=GRID, lw=.6); ax.set_axisbelow(True)
for s in ("top", "right"): ax.spines[s].set_visible(False)
ax.legend(frameon=False, loc="upper right")
fig.tight_layout(); fig.savefig("frontier.png")

# 2. glide-path heatmap for amortize, no ladder (training set)
lv = np.round(np.arange(0, 1.01, .1), 1)
for metric, fname, title in [("p5_pathmin", "glide_floor.png", "Income floor (p5 of lowest month)"),
                             ("p5_month", "glide_p5month.png", "p5 of all months")]:
    Z = np.zeros((11, 11))
    for r in res:
        if r.strategy == "amortize" and r.frac == 0:
            i, j = int(round(r.e0 * 10)), int(round(r.e1 * 10))
            Z[i, j] = max(Z[i, j], r.m[metric])
    fig, ax = plt.subplots(figsize=(6.5, 5.5), dpi=200)
    im = ax.imshow(Z, origin="lower", cmap="Blues", vmin=Z.min(), vmax=Z.max())
    ax.set_xticks(range(11), [f"{int(v*100)}" for v in lv]); ax.set_yticks(range(11), [f"{int(v*100)}" for v in lv])
    ax.set_xlabel("Stock % at year 30"); ax.set_ylabel("Stock % at year 0")
    ax.set_title(f"Amortize, best assumed rate per cell: {title}, $/mo", loc="left", fontsize=10)
    bi, bj = np.unravel_index(Z.argmax(), Z.shape)
    for i in range(11):
        for j in range(11):
            if (i + j) % 2 == 0 or (i, j) == (bi, bj):
                ax.text(j, i, f"{Z[i,j]/1000:.2f}k", ha="center", va="center", fontsize=6,
                        color="white" if Z[i, j] > Z.min() + .6 * (Z.max() - Z.min()) else TXT,
                        fontweight="bold" if (i, j) == (bi, bj) else None)
    for s in ax.spines.values(): s.set_visible(False)
    fig.colorbar(im, ax=ax, shrink=.8)
    fig.tight_layout(); fig.savefig(fname)
print("ok")
