import { Reader } from '@/components/reading/reader';

// Texts are static files read in the browser, so this page is a client shell that loads one.
export default async function ReadingTextPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <Reader slug={decodeURIComponent(slug)} />;
}
