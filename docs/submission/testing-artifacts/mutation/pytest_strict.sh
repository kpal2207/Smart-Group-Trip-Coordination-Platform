#!/bin/sh
# Test runner for mutmut 2.x. mutmut counts a mutant as killed only when the
# test command exits with 1, but pytest exits with 2-4 when a mutant breaks
# test collection or imports. Map every non-zero exit to 1 so those mutants
# are counted as killed.
python -m pytest -q -x -p no:cacheprovider "$@" >/dev/null 2>&1
[ $? -eq 0 ] && exit 0 || exit 1
