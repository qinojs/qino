# Quirks

Known browser quirks encountered in `cms.cont.my.tasks`. Check this file before changing the row layout.

### Firefox: a date field is as wide as its content
- **Symptom:** In a list of rows, an empty date field (`TT.MM.JJJJ`) is wider than a filled one (`06.12.2026`), so what stands beside it doesn't line up.
- **Cause:** Firefox sizes `input[type=date]` and `input[type=datetime-local]` to their content, the letters of the empty pattern wider than digits; Chrome gives them one width. `field-sizing` isn't in Firefox.
- **Workaround:** A monospace font for the field: pattern and date have as many characters, each as wide. No width in CSS
  fits every font and padding (a fixed one cuts a wide font, a minimum one is too narrow for it); measuring in JS was tried
  and dropped. A site that wants another font sets it, at the price of the quirk.
