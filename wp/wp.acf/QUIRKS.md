# Editor controls

- The repeated class selector in `.u2-unstyle` sets `display:inline` with higher specificity than the base `[hidden]` rule. Conditional fields must remove that class when hidden. Disable the fieldset too so hidden required inputs do not block submission.
- `HTMLCollection` is live. Snapshot the repeater row's children before moving them into table cells, or every other field is skipped.
