import type { MetadataRoute } from 'next';
import { DEFAULT_THEME } from '@/themes/registry';

/** Lets phones add VocabX to the home screen as an app of its own (standalone window). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'VocabX',
    short_name: 'VocabX',
    description: 'Вивчайте слова з інтервальним повторенням: картки, вікторини, ліги.',
    lang: 'uk',
    id: '/',
    categories: ['education'],
    start_url: '/',
    display: 'standalone',
    background_color: DEFAULT_THEME.colors.bg,
    theme_color: '#4f46e5',
    // "Share" from another app lands on the form for a text of one's own (a GET with the text in
    // the address: no service worker is needed, and nothing is saved before the learner confirms).
    share_target: {
      action: '/reading/new',
      method: 'GET',
      params: { title: 'title', text: 'text', url: 'url' },
    },
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
