'use client';

import { readingSettingsOf, type ReadingSettings } from '@vocabx/core';
import { useCallback, useEffect, useState } from 'react';
import { useRepos } from '@/lib/repos';

export interface ReadingSettingsState {
  settings: ReadingSettings;
  /** The learner has been through the topic choice (or skipped it). */
  chosen: boolean;
}

/**
 * The reading settings of this device (`AppSettings.reading`); null while loading. `save` keeps a
 * change at once and writes it to the device.
 */
export function useReadingSettings(): [
  ReadingSettingsState | null,
  (next: ReadingSettings) => void,
] {
  const repos = useRepos();
  const [state, setState] = useState<ReadingSettingsState | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void repos.settings.get().then((s) => {
      if (!ctrl.signal.aborted)
        setState({ settings: readingSettingsOf(s), chosen: s.reading !== undefined });
    });
    return () => ctrl.abort();
  }, [repos]);

  const save = useCallback(
    (next: ReadingSettings) => {
      setState({ settings: next, chosen: true });
      void repos.settings.update({ reading: next });
    },
    [repos],
  );
  return [state, save];
}
