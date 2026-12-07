---
kind: upgrade-guide
description: "Desktop builds use UTC daily numbering and calendar precedence instead of comparing timestamp lengths."
---
# Desktop builds use UTC dates and daily sequences

English | [中文](guide.zh.md)

## Change

Windows and macOS automatic builds use `<product>.YYYYMMDD.sequence` in UTC. The one-step Windows script uses the same discovery logic. Manual build versions must contain a valid calendar date and numeric suffix; arbitrary suffixes such as `.1` are rejected. Stable products retain the `-test` marker.

Official product versions, including `alpha`, `beta`, and `rc`, retain SemVer precedence. Builds of the same product compare the date first and then the sequence, including the first eight digits of retained Windows timestamps. Time breaks ties between timestamp builds with the same sequence; daily format follows timestamp format at equal date and sequence. Update selection, minimum-supported versions, and publication checks share this policy. Feed versions, filenames, hashes, OS compatibility checks, and rollout eligibility are unchanged.

## Migration

1. Use UTC dates and the next unused sequence for new builds. Automatic discovery counts retained timestamp bridge builds when choosing that sequence.
2. For installed clients that still use plain SemVer, publish one Windows timestamp bridge containing the updated comparison. Its version must exceed the installed timestamp under plain SemVer. Such clients cannot discover a smaller daily version until the bridge is installed; manual installation is the alternative. Keep automatic downgrades disabled.
3. After the bridge, publish daily versions with a later date or a higher sequence on the same date. For example, `0.2.3-alpha.3.20261207.3` follows bridge `0.2.3-alpha.3.20261207143119.2` under the updated policy. Preserve the official product prefix and verify that the client offers the intended version before installing.
