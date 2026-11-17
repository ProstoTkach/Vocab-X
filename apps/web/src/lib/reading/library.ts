// The reading library is static files: `/reading/<lang>/latest.json` names the manifest, the
// manifest lists the texts, each text is one file (all written by `pnpm reading:validate`).
// Files with a hash in the name never change, so they are kept for the life of the page.
import type { LangCode, Manifest, ReadingText } from '@vocabx/core';

const base = (lang: LangCode) => `/reading/${lang}`;
const manifests = new Map<LangCode, Promise<Manifest>>();
const texts = new Map<string, Promise<ReadingText>>();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`reading: ${url} → ${res.status}`);
  return (await res.json()) as T;
}

/** The manifest of a language; rejects when there is no library for it or no network. */
export function loadManifest(lang: LangCode): Promise<Manifest> {
  let p = manifests.get(lang);
  if (!p) {
    p = getJson<{ manifest: string }>(`${base(lang)}/latest.json`).then((l) =>
      getJson<Manifest>(`${base(lang)}/${l.manifest}`),
    );
    p.catch(() => manifests.delete(lang));
    manifests.set(lang, p);
  }
  return p;
}

export function loadText(lang: LangCode, file: string): Promise<ReadingText> {
  const key = `${lang}/${file}`;
  let p = texts.get(key);
  if (!p) {
    p = getJson<ReadingText>(`${base(lang)}/${file}`);
    p.catch(() => texts.delete(key));
    texts.set(key, p);
  }
  return p;
}
