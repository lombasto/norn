# pytest-junit fixture

`junit.xml` is hand-recorded: the file pytest 8 writes for `python -m pytest tests/test_a.py --junitxml=junit.xml -o junit_family=xunit1`
run in this folder (xunit1: each case carries `file` and its 0-based `line`). Written by hand so the tests that read it
(tests/junit.test.mjs, tests/dod-gate.test.mjs) need no pytest installed; `fake-pytest.mjs` stands in for pytest in the gate tests.
`test_param[2]` fails on purpose: the summed row of `test_param` is then not ok. Change `tests/test_a.py` and this file together.
