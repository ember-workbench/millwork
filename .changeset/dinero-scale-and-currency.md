---
'@millwork-ts/dinero': patch
---

The `dinero` codec has three fixes. `equals` no longer throws when the scales of two amounts are far apart. A scale larger than 1000 on the wire is now bad input. The `currencies` option now finds a code that is not in upper case, such as `sUSD`.
