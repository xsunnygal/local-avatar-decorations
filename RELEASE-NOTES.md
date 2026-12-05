# v0.1.1 compatibility preview

- Fixes a case where an avatar decoration only appeared in the bottom-left account panel. The shared avatar patch now works on the returned avatar URL.
- Makes nameplate and profile patches compatible with the native Discord path and the one modified by EditUsers. Existing preview overrides are preserved.
- No relay changes or new server setup.

**Vesktop users:** Download `local-avatar-decorations-vesktop.zip`, extract it, and select the included `dist` folder under **Vesktop → Open Developer Settings → Vencord Location**. Fully restart and enable **LocalAvatarDecorations**. If you already use a custom Vencord checkout, add the plugin source from `local-avatar-decorations.zip` to that checkout and rebuild to retain your other custom plugins.

Built on Vencord commit `4a96887e`. The build, type check, and 49 tests pass. Live confirmation on the affected client is still pending.
