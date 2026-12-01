# roadmap-replan: every planned stage checked against main 36a850f (Solve Shack 0.9.3)

Written 1 December 2026 by a read-only planner run (fixture: only the questions section is kept).

## Questions for the owner

1. NEQIT (RM-12): (a) show it only, "up to N iterations per substep" under Load steps; (b) use it as a cap in the iteration estimate; (c) use it only in the run outlook (S1 already reads it as "iterations 13, 10, 15 against NEQIT 30"); (d) leave it in MCP only. I would take (c) now and (a) with S4.
2. A time factor for plastic models (RM-12 TB): (a) Solve Shack keeps its own record of material nonlinearity per run beside the frozen history, so a factor can be fitted later; (b) carry it in the learning export only; (c) keep it a caution for good; (d) ask the history's owner to add a field to the frozen format. I would take (a).
3. m1-sealpack (RM-13): (a) you export that family's runs into solve-shack/learning/ and a lane fits it; (b) rely on calibration from an earlier run (it corrects it today); (c) drop the stage. I would take (b) and close the stage unless you plan more m1-sealpack runs.
4. Graph zoom / pan (RM-38, plan graph-qtgraphs Q1 and Q2): (a) Solve Shack drops QT_QUICK_BACKEND=software from its own process and pins the newest PySide6 on which Qt Graphs draws (6.11.1 unless a newer 6.12.x works); (b) wait for a fixed PySide6; (c) keep pyqtgraph and make it cheaper without a GPU (antialias off while dragging); (d) draw the plots ourselves on Qt Quick. I would take (c) as a quick lane after job-switch-flat (it holds plots.py), and (a) later if (c) is not enough.
5. Instance stats (RM-36 S4): (a) an Instances page beside Jobs and New job; (b) a pane on New job beside the ranked layouts; (c) MCP only; (d) drop the page and keep the facts in the layouts' tool tips. I would take (b): no new page, and the facts are read where the layout is chosen.
6. Solve health S2 (.nlh of a displacement tracker): (a) build from the thermal files only and accept any ITEM/COMP; (b) you run one small model with a displacement tracker in Mechanical and give the files; (c) a run on the RSM queue Claude; (d) skip S2 and rely on file.mntr. I would take (a), then (b) when you next run a PF model with a tracker.
7. Large real jobs (RM-17): (a) you copy one large job's solve.out, a residual file over 64 MiB and the input file to a scratch folder for a measuring lane; (b) a lane measures on your next live PF4 run while you watch it; (c) keep the synthetic 1.55 M node measurement as enough; (d) drop RM-17. I would take (a). Also: how many nodes has PF4? It is not recorded anywhere.
8. Input file only on the cluster (RM-18): (a) download the whole input file when the Model tab is shown; (b) read the surface on the cluster's login node and download only that; (c) keep "Choose input file…" (today); (d) download only on a button press, with its size shown. I would take (d): it is the smallest change and the owner's files are usually on this PC.
9. Residual peaks on midside nodes (RM-18): (a) the mesh reader gives each midside node its edge's two corners and the colour takes the larger value; (b) colour by the nearest corner node found in numpy; (c) leave it (markers and texts are exact); I would take (c) unless you have been misled by a colour, then (a) after gil-copies.
10. Ideas RM-15 (warn on capacity waits) and RM-6 (OpenSSH keys): (a) keep as ideas; (b) queue RM-15 (small, New job page); (c) queue RM-6; (d) drop both. I would take (a); RM-34's queue watchdog already handles a job stuck on capacity.

## DONE
