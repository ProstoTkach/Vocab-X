import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/page-header';
import { OwnTextForm } from '@/components/reading/own-text-form';
import { OWN_LIMITS } from '@vocabx/core';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('reading');
  return { title: t('own.form.title') };
}

type Param = string | string[] | undefined;
const one = (p: Param) => (Array.isArray(p) ? p[0] : p) ?? '';

/**
 * Also the share target of the installed app (`share_target` in the manifest): the share sheet
 * opens this page with `?title=&text=&url=`, and the form is filled for the learner to confirm.
 * Nothing is saved from the address alone.
 */
export default async function NewOwnTextPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const t = await getTranslations('reading');
  const q = await searchParams;
  // Some apps put the shared text in `url` (a page address, or a text that looks like one).
  const text = one(q.text) || one(q.url);
  return (
    <>
      <PageHeader title={t('own.form.title')} />
      <OwnTextForm
        key={`${one(q.title)}|${text.length}`}
        initialTitle={one(q.title).slice(0, OWN_LIMITS.title)}
        initialText={text}
        shared={text !== ''}
      />
    </>
  );
}
