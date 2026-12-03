## Fixes

- If `permissions.yaml` sets Plan edits or Questions to `idgaf`, neither of which offers that level, you now get a notice saying it is read as Permissive or Delegate. The level that applies is the same as before. The notice shows in Settings, in `continuous doctor` and when the terminal agent starts.
- `continuous --resume` no longer says that the earlier run's IDGAF flag was not carried over when this run is already at IDGAF, or has no safety check on, through your saved levels.
