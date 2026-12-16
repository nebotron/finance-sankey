# Retirement glide paths and withdrawal strategies: maximizing p5 monthly income

**Setup.** $1,000,000, 30-year horizon (360 months), all figures in **real (today's) dollars per month**. Monthly withdrawals at the start of each month, monthly rebalancing, no fees or taxes. Returns are US real stock total return and real 10-year Treasury total return from Shiller's monthly data, 1871–2024 (stocks 7.0%/yr real, bonds 2.4%/yr real).

**Scenarios.**
- *Search set:* 4,000 stationary block-bootstrap paths (mean block 5 years).
- *Test set:* 20,000 fresh bootstrap paths. All numbers below are from this set unless noted.
- *Haircut:* 20,000 paths with stocks −2%/yr and bonds −0.5%/yr, a stand-in for lower future returns than the US-history record.
- *Historical:* all 1,477 overlapping 30-year windows starting 1871–1994.

**Two p5 metrics.**
- **Floor** = 5th percentile, across scenarios, of each scenario's *lowest* month. Read it as: "in 95% of scenarios you never get less than this." This is the main objective.
- **p5 of all months** = 5th percentile over every scenario-month. It is reported too, but it can be gamed: a fixed 5% withdrawal scores highest on it while running out of money in 19–23% of scenarios, because the empty months stay under 5% of all months.

## Strategies searched

121 linear glide paths (start × end stock share, each 0–100% in steps of 10%) × 5 withdrawal rules × their parameter grids × 5 TIPS-ladder fractions, about 28,500 combinations.

| Rule | Monthly withdrawal |
|---|---|
| Constant | fixed real $ = rate × $1M / 12 (the "4% rule" family) |
| Percent | rate × current balance / 12 |
| Amortize (VPW) | balance × level payment that would empty it by month 360 at an assumed real return |
| Amortize, smoothed | amortize, reset yearly, with cuts capped at 5% and raises at 10% |
| Guardrails | Guyton-Klinger style: cut 10% if the current rate rises above 1.2× the initial rate (only while more than 15 years remain), raise 10% if it falls below 0.8× |
| TIPS ladder | a fraction of the portfolio buys a 30-year real ladder at an assumed **2.0% real** yield, paying $3,687/mo per $1M, guaranteed |

## Results (no ladder, best settings found per rule)

| Rule (best settings) | Floor (test) | Floor (haircut) | Floor (historical) | p5 all months | Median month | Runs out |
|---|---:|---:|---:|---:|---:|---:|
| **TIPS ladder 100%, 2% real** | **$3,687** | **$3,687** | **$3,687** | **$3,687** | $3,687 | never (by design) |
| Constant 3.5%, 60% stocks | $2,917 | **$0** | $2,917 | $2,917 | $2,917 | 2.9% (8.8% haircut) |
| Constant 3.0%, 60% stocks | $2,500 | $2,500 | $2,500 | $2,500 | $2,500 | 1.0% (3.6% haircut) |
| Amortize @2.5%, 50% stocks flat | $1,961 | $1,559 | $1,981 | $2,881 | $5,256 | spends to $0 at month 360 by design |
| Amortize @2.5%, 50%→100% stocks | $1,812 | $1,333 | $2,018 | $2,931 | $5,649 | spends to $0 at month 360 by design |
| Guardrails 4.75%, 60%→70% stocks | $1,893 | $1,242 | $1,893 | $2,337 | $3,958 | 1.0% |
| Percent 4.5%, 70%→50% stocks | $1,249 | $911 | $1,413 | $2,020 | $4,203 | never |
| Amortize, smoothed | $0 | $0 | $0 | ≤$2,947 | — | 33–36% (the cut cap breaks the end-of-horizon math) |

## Findings

1. **If p5 is the only goal, a TIPS ladder wins and it is not close.** At 2% real it guarantees $3,687/mo, about 26% more than the best risky floor (constant 3.5%) and 88% more than the best variable rule. A ladder still beats every risky floor at a 0% real yield ($2,778/mo). The best *p5 of all months* from a risky strategy ($2,931) only matches a ladder yielding about 0.4% real. TIPS yields were last that low in 2020–22. **Check today's TIPS yields before acting; this is the single most important input.**
2. **Mixing is a straight-line trade-off.** The ladder adds a constant, so p5 is exactly linear in the ladder fraction. The best p5 is therefore always at a corner: all ladder when yields are positive. Partial ladders exist only to buy upside. See `frontier.png`: with amortize on the risky sleeve, each 25% moved into the ladder raises the floor about $430/mo and lowers the median about $390/mo.
3. **Constant-dollar withdrawals have the best risky floor, but they fall off a cliff.** At 3.5% the floor is $2,917 in the test set, and $0 once returns are haircut, because more than 5% of scenarios run dry. Their "p5" measures how often they fail, not how much income you lose when they do. 3.0% held up in every scenario set.
4. **Amortization (VPW) is the best rule that never fails.** Use about a 2.5% assumed real return with roughly 40–60% stocks. It cannot run dry, has a much higher median ($5,256), and degrades gradually under the haircut ($1,559) rather than collapsing.
5. **The glide path matters much less than the withdrawal rule and the ladder fraction.** Across the 121 glide paths, the amortize floor only ranges from $1,400 to $2,000 (`glide_floor.png`).
   - For the floor, the best region is a flat or gently varying 40–60% stock allocation.
   - For p5 of all months, a **rising** path (50%→100%, `glide_p5month.png`) wins, matching the bond-tent / rising-equity research.
   - 100% stocks at the start is consistently worst.
6. **Pairing a ladder with risky assets.** Combine a ladder for the floor you need with a 50–60% stock *amortize* sleeve for upside. The rising-equity sleeve is reasonable when it sits on top of a ladder floor, because the ladder already covers the early sequence risk.

## Caveats

- **Fixed 30-year horizon.** Your remaining lifetime is uncertain. A ladder to a fixed age leaves longevity risk; a life annuity (SPIA) pools mortality and pays more than a same-length ladder, but it was not modeled.
- **US-only history** is a favorable sample; the haircut scenario is a crude hedge against that.
- **No other income.** No taxes, fees, Social Security, or other income are modeled. Social Security is itself an inflation-indexed floor, which reduces how much ladder you need.
- **TIPS assumptions.** TIPS ladders are modeled analytically at a flat yield, with no reinvestment or tax drag. The bond series is nominal 10-year Treasuries converted to real.

## Reproduce

```bash
pip install numpy pandas xlrd matplotlib
python run.py      # ~11 min; downloads Shiller data into ./data, writes results.json
python charts.py   # frontier.png, glide_floor.png, glide_p5month.png
```
