---
'@millwork-ts/core': patch
---

Core has eight fixes.

- `money`: a scale larger than 1000 on the `minor-scaled` or `snapshot` wire is bad input. It made `equals` block for seconds.
- `ratio`: the codec reads a negative term, and writes a very small or a very large term with no exponent.
- `latlng`: the `string` wire has no exponent, so the codec can read it again.
- `mime-type` and `parseRfc9557` keep a parameter or an annotation with the name `__proto__`.
- `parseIsoDuration`: a unit that is not a safe integer is bad input.
- `multipleOf` in the field rules accepts each decimal multiple: 19.99 is a multiple of 0.01.
- `ShapeArray.move` from an index that has no member changes nothing.
