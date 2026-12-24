---
'@millwork-ts/quantity': patch
---

The `quantity` codec now treats a unit with its own number as bad input. It read `{ value: 2, unit: '3 kg' }` as 2 kg.
