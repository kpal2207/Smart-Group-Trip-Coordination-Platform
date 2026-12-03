# Mutation testing artifacts

Supporting files for `11_Mutation_Testing`.

| File | Contents |
|---|---|
| `run_mutation.sh` | Reproduces the runs for all six modules (or the ones named as arguments). Needs Bash 4+ and `pip install mutmut==2.5.1`; run it by absolute path from the root of a separate checkout (`git checkout 9307164` for the baseline). Runs on in-memory SQLite like the normal test suite and writes its result databases into `mutmut-cache/` next to itself. |
| `pytest_strict.sh` | Test runner used by `run_mutation.sh`. mutmut 2.x counts a mutant as killed only on pytest exit code 1; this script maps every non-zero exit (for example 4, when a mutant breaks imports) to 1. |
| `classification.md` | Summary with raw and adjusted scores, the equivalent mutants with reasons, and every surviving mutant as a diff with its class. |
| `survivors/<module>.txt` | Diff of every mutant that survived the original run. |
| `rerun-results.txt` | Pytest exit code of each survivor when re-run with `pytest_strict.sh` (0 = survived; anything else = killed). |
| `mutmut-cache/<module>.sqlite` | Raw mutmut result databases of the original runs. Use with `mutmut results` / `mutmut show <id>` after copying one to `backend/.mutmut-cache`. In `rate_limits.sqlite`, mutants 3 and 24 are stored as survived; the re-run shows they are killed. |

The runs were made on the release code (`develop` at commit 9307164, pull request #91). Results: 387 mutants, 259 killed or timed out (raw score 66.9%); 13 equivalent mutants, adjusted score 69.3%. Pull requests #96 and #98, merged later, add tests for the findings; scores after them need a new run.
