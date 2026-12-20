# Desktop voice renderer

The microphone beside Attach dictates a draft. Packaged builds include offline voices and expose optional Voice preferences. Development builds also offer model management. Completed assistant replies use their existing gutter for Read aloud. Streaming text, thinking, tool entries and user messages have no playback action.

Recording requires an explicit action. The renderer arms the desktop bridge immediately before requesting audio-only microphone access. Stop or the 30-second limit releases the tracks and adds the words to the current editable draft. Sending, switching drafts, hiding the controls, cancelling or unmounting discards the in-flight result. Existing typed text and images are preserved.

Read aloud sends one chunk of rendered reply text at a time to the local speech bridge. Preview uses the same playback path. Closing setup stops its preview. Speaker, speed and volume are window-local preferences stored with the renderer's local storage. Setup polls the bridge while the model download runs. Closing setup leaves an explicitly started install running, and reopening it shows progress and the cancel action.

The renderer tests cover draft insertion, speech chunk bounds, PCM bounds, microphone permission ordering and cancellation races. The integrated desktop check needs the voice main-process handlers or a test-only fixture.
