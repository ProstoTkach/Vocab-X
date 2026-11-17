# Licence of the word data (`en.json`)

`en.json` (lemmas in frequency order, CEFR levels, inflected forms) is a database derived from the
sources below by `pnpm lexicon:build` (`tools/reading-validate/src/lexicon-build.ts`). It is
licensed under the **Creative Commons Attribution-ShareAlike 4.0 International** licence
(https://creativecommons.org/licenses/by-sa/4.0/), as two of its sources require. The code of
VocabX is not part of this database and keeps its own licence.

Changes made to the sources: forms were mapped to lemmas, the counts of all forms of a lemma were
summed, American spellings were joined to the British ones, and only the first 20 000 lemmas were
kept (with the CEFR-tagged lemmas beyond them).

## Sources

- **CEFR-J Wordlist Version 1.5.** Compiled by Yukio Tono, Tokyo University of Foreign Studies.
  Retrieved from http://www.cefr-j.org/download.html (through
  https://github.com/openlanguageprofiles/olp-en-cefrj). Copyright Tono Laboratory, TUFS. Used
  with no charge, with this citation, as its terms allow for research and commercial purposes.
  Neither CEFR-J nor Open Language Profiles is responsible or liable for any inaccuracies in the
  dataset or any damage resulting from using it.
- **Octanove Vocabulary Profile C1/C2, version 1.0.** Octanove Labs (http://www.octanove.com/),
  https://github.com/openlanguageprofiles/olp-en-cefrj. CC BY-SA 4.0.
- **FrequencyWords**, English, 2018, 50 000 words. Hermit Dave,
  https://github.com/hermitdave/FrequencyWords, built from OpenSubtitles 2018
  (http://opus.nlpl.eu/OpenSubtitles2018.php). Content under CC BY-SA 4.0.
- **AGID (Automatically Generated Inflection Database)**, 2016.01.19. Kevin Atkinson,
  http://wordlist.aspell.net/. The notices its licence asks to keep:

  > Copyright 2000-2014 by Kevin Atkinson
  >
  > Permission to use, copy, modify, distribute and sell this database, the associated scripts,
  > the output created form the scripts and its documentation for any purpose is hereby granted
  > without fee, provided that the above copyright notice appears in all copies and that both that
  > copyright notice and this permission notice appear in supporting documentation. Kevin Atkinson
  > makes no representations about the suitability of this array for any purpose. It is provided
  > "as is" without express or implied warranty.

  AGID's part-of-speech data comes from Alan Beale's 2of12id and from WordNet, under this
  licence:

  > This software and database is being provided to you, the LICENSEE, by Princeton University
  > under the following license. By obtaining, using and/or copying this software and database,
  > you agree that you have read, understood, and will comply with these terms and conditions.:
  >
  > Permission to use, copy, modify and distribute this software and database and its
  > documentation for any purpose and without fee or royalty is hereby granted, provided that you
  > agree to comply with the following copyright notice and statements, including the disclaimer,
  > and that the same appear on ALL copies of the software, database and documentation, including
  > modifications that you make for internal use or for distribution.
  >
  > WordNet 1.6 Copyright 1997 by Princeton University. All rights reserved.
  >
  > THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON UNIVERSITY MAKES NO
  > REPRESENTATIONS OR WARRANTIES, EXPRESS OR IMPLIED. BY WAY OF EXAMPLE, BUT NOT LIMITATION,
  > PRINCETON UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT- ABILITY OR FITNESS FOR
  > ANY PARTICULAR PURPOSE OR THAT THE USE OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL
  > NOT INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS.
  >
  > The name of Princeton University or Princeton may not be used in advertising or publicity
  > pertaining to distribution of the software and/or database. Title to copyright in this
  > software, database and any associated documentation shall at all times remain with Princeton
  > University and LICENSEE agrees to preserve same.
