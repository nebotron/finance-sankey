# Sankey layout prototypes

Throwaway experiments comparing ways to make the Sankey's columns line up. Not part of the
app build. Every image uses the app's bundled sample data, run through the app's own import,
categorize and `buildFlows` code.

Each approach is drawn twice:

- **flat**: the app's current shape (income sources → Income → categories)
- **deep**: a 4-column shape (sources → Income → Taxes / Needs / Wants / Saved → categories),
  where alignment problems pile up

```bash
cd prototypes/sankey && npm install
NODE_PATH=$(npm root -g) npm run render   # writes out/*.png
```

## Findings

| | Approach | Columns line up? | Labels | Notes |
|---|---|---|---|---|
| A | d3-sankey, current settings | Partly: the hub floats, small sources bunch up | Crowd on small nodes | `sankeyJustify` pushes Taxes and Saved to the last column in the deep shape |
| B | d3-sankey tuned (`sankeyLeft`, 64 iterations) | Better: sinks stay in their own column | Still touch on small nodes | One-line change from A |
| C | **Custom layout: aligned to parent ports** | **Yes: each node sits level with where its flow leaves the parent** | **Never overlap (label-sized minimum slot)** | About 120 lines. Same order every time, no relaxation passes |
| D | Custom layout: straight bands | Exactly: every ribbon is horizontal | Never overlap | Parents become spans with gaps, so the hub and buckets no longer read as one bar |
| E | Apache ECharts | Relaxation reorders nodes (Taxes moves) | Overlap even with `moveOverlap` | Easy hover and zoom, about 1 MB |
| F | Plotly | Reorders and crosses ribbons | In-node labels collide | About 3.5 MB; worst fit here |

**Recommendation: C.** Keep d3-sankey's link-path helper, or drop the dependency, and
replace the layout with the deterministic "aligned + slots" pass in `scripts/render.mjs`
(`customLayout(..., 'aligned')`). Other libraries (Nivo, Recharts) wrap the same d3-sankey
relaxation, so they wouldn't fix the alignment.
