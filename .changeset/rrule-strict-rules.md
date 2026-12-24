---
'@millwork-ts/rrule': patch
---

The `rrule` codec now treats these rules as bad input: an `INTERVAL` below 1, a `BYMONTHDAY` of 0 only, a `BYEASTER` that is not a number, and an `EXRULE` that breaks a rule for `RRULE` lines, such as `FREQ=SECONDLY`. rrule can iterate most of them with no end.
