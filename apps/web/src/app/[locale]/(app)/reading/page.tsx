import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/page-header';
import { ReadingTab } from '@/components/reading/reading-tab';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('reading');
  return { title: t('title') };
}

export default async function ReadingPage() {
  const t = await getTranslations('reading');
  return (
    <>
      <PageHeader title={t('title')} intro={t('intro')} />
      <ReadingTab />
    </>
  );
}
