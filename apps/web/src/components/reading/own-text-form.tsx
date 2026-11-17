'use client';

import {
  checkOwnText,
  newOwnId,
  OWN_LIMITS,
  titleFromBody,
  type LangCode,
  type OwnRejection,
} from '@vocabx/core';
import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { BackLink } from '@/components/back-link';
import { Button } from '@/components/ui/button';
import { FieldShell, inputClass, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { track } from '@/lib/analytics';
import { useClock } from '@/lib/clock';
import { cx } from '@/lib/cx';
import { useRepos } from '@/lib/repos';

/** A file bigger than this is not read: even a text in a 3-byte script fits the limit well under it. */
const MAX_FILE_BYTES = OWN_LIMITS.chars * 4;

type FormError = OwnRejection | 'saveFailed' | 'fileFailed' | 'fileType';

/**
 * Adds a text of the learner's own: typed or pasted, read from a `.txt` file, or handed over by
 * another app (share target: `?title=&text=`). It is kept on the device, within `OWN_LIMITS`; a
 * text over the limit is refused with the reason, never cut.
 */
export function OwnTextForm({
  initialTitle = '',
  initialText = '',
  shared = false,
}: {
  initialTitle?: string;
  initialText?: string;
  /** The text came from the share sheet: say so, the learner confirms it. */
  shared?: boolean;
}) {
  const t = useTranslations('reading');
  const repos = useRepos();
  const router = useRouter();
  const { clock } = useClock();
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialText);
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fromFile = useRef(false);

  const readFile = async (file: File) => {
    if (!/\.txt$/i.test(file.name) && file.type !== 'text/plain') return setError('fileType');
    if (file.size > MAX_FILE_BYTES) return setError('tooLong');
    try {
      setBody(await file.text());
      fromFile.current = true;
      if (!title) setTitle(file.name.replace(/\.txt$/i, '').slice(0, OWN_LIMITS.title));
      setError(null);
    } catch {
      setError('fileFailed');
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const profile = await repos.profile.get();
      const existing = await repos.ownTexts.get();
      const check = checkOwnText(body, existing);
      if (!check.ok) return setError(check.reason);
      const now = clock.now();
      const id = newOwnId(existing, now);
      const lang: LangCode = profile?.activeTargetLang ?? 'en';
      try {
        await repos.ownTexts.save({
          ...existing,
          [id]: {
            id,
            lang,
            title: title.trim().slice(0, OWN_LIMITS.title) || titleFromBody(check.body),
            body: check.body,
            createdAt: now,
          },
        });
      } catch {
        // The device refused the write (storage full).
        return setError('saveFailed');
      }
      track('reading_own_save', { count: check.body.length, from_file: fromFile.current });
      router.push(`/reading/${id}`);
    } finally {
      setBusy(false);
    }
  };

  const errorText = error
    ? t(`own.form.errors.${error}`, { max: error === 'full' ? OWN_LIMITS.texts : OWN_LIMITS.chars })
    : null;
  const over = body.length > OWN_LIMITS.chars;

  return (
    <div className="mx-auto flex max-w-prose flex-col gap-4" data-testid="own-form">
      <BackLink href="/reading" label={t('back')} />
      <p className="text-fg-muted">{t('own.form.intro')}</p>
      {shared && (
        <p className="rounded-control bg-surface-2 px-3 py-2 text-sm" data-testid="own-shared">
          {t('own.form.shared')}
        </p>
      )}
      <TextField
        label={t('own.form.titleLabel')}
        hint={t('own.form.titleHint')}
        value={title}
        maxLength={OWN_LIMITS.title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <FieldShell label={t('own.form.bodyLabel')} error={over ? errorText : null}>
        {(id, describedBy) => (
          <>
            <textarea
              id={id}
              aria-describedby={describedBy}
              aria-invalid={over ? true : undefined}
              value={body}
              rows={12}
              placeholder={t('own.form.bodyPlaceholder')}
              onChange={(e) => {
                setBody(e.target.value);
                setError(null);
              }}
              className={cx(inputClass, 'block resize-y py-2.5')}
            />
            <p
              className={cx(
                'text-end text-xs tabular-nums',
                over ? 'text-danger' : 'text-fg-muted',
              )}
            >
              {t('own.form.counter', { count: body.length, max: OWN_LIMITS.chars })}
            </p>
          </>
        )}
      </FieldShell>
      {errorText && !over && (
        <p role="alert" className="text-sm text-danger" data-testid="own-error">
          {errorText}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <input
          ref={fileInput}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          data-testid="own-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void readFile(file);
          }}
        />
        <Button variant="secondary" onClick={() => fileInput.current?.click()}>
          <FileText aria-hidden className="size-4" />
          {t('own.form.file')}
        </Button>
        <Button onClick={() => void save()} disabled={busy || over} data-testid="own-save">
          {t('own.form.save')}
        </Button>
      </div>
    </div>
  );
}
