# Build the best Rubik's Cube solver, 6 December 2026 — Variant A

[![Competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gshop0164-commits/s6d-rubik-a/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/gshop0164-commits/s6d-rubik-a/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A from-scratch two-phase solver (Kociemba's method, re-derived here): phase 1 drives the cube into the subgroup G1 with an IDA* search guided by three pruning tables (twist+slice, flip+slice, twist+flip); phase 2 solves inside G1 with a second IDA* guided by permutation pruning tables. On the kit's practice set it solves 10/10 cubes in 19–21 moves (average 20.3) in about 6 seconds of the 60-second wall budget.

## How it works

`main.ts` (Node 22, standard library only) reads `/input/<id>/cube.txt` for each of the 10 instances, searches, and writes `/output/<id>/solution.txt` (or the `$MAKEFUN_INPUT_DIR` / `$MAKEFUN_OUTPUT_DIR` paths when set). The pruning and move tables in `tables/` were built offline by the generator script from the cubie model and the competition's own move definitions, so the run spends its wall budget on search instead of table building.

Run it locally on the practice set:

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/rubik-a-out node main.ts
```
