# Optional MP4 timing companion

For a rendered movie `demo.mp4`, a recorder can create `demo.mp4.timing.json` on explicit request. Neither the movie nor a v1/v2 package depends on this file. Treat the two files as a pair, never silently replace a previous companion. The recipient needs access to both.

- `schema` is `clickvideo.timing/1`. `videoSha256` is the lowercase hex SHA-256 of the completed MP4. This detects accidental substitution. It does not establish origin or grant access.
- `durationMs` is the positive integer edited timeline duration before frame and audio packet rounding. All times are on that timeline. Ranges are left inclusive, right exclusive.
- `clicksMs` is a sorted list of retained click times including double and right clicks, rounded within the containing output span. Password clicks and clicks during any active mask are omitted (including its last millisecond as rendered). These are recorded actions, not evidence of a visible result.
- `cameraGapsMs` lists ordered pairs of output milliseconds where an enabled camera layer has a recorded outage. Adjacent intervals coalesce. `hasRedactions` indicates whether a mask intersects the retained timeline.
- Do not include source coordinates, paths, text, input values, removed events, screenshots, audio or source timestamps. Time patterns can also be sensitive. Treat this file as optional local metadata.

Call `compileTimeline(cuts, speedRamps, durationMs)` on validated recipe data. Use `visibleAt` for events and `visibleIntervals` for ranges. Only the editor scrubber should clamp gaps with `outputAt`. See [timing fixture](../fixtures/timing.json) for a shared example. After computing the digest over the delivered movie, use `readDeliveryTiming(doc, digest)` to validate and select known fields. Always apply host authorization separately.
