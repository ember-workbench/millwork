---
'@millwork-ts/color': patch
---

`color.equals` now reads a channel that is `none` as 0, so `rgb(none 144 255)` equals itself. `color.isValue` is now false for an object whose `mode` is an inherited name, such as `constructor`.
