'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardText, CardTitle } from '@/components/ui/card';
import { ChipGroup } from '@/components/ui/chips';
import { useTopicLabel } from './topic-label';

/**
 * The first visit to the reading tab: which topics the learner likes. Choosing (or skipping) is
 * remembered, so it is asked once; the topics can be changed in the reading settings.
 */
export function TopicPicker({
  topics,
  onDone,
}: {
  /** Topics of the library, the most common first. */
  topics: readonly string[];
  onDone: (picked: string[]) => void;
}) {
  const t = useTranslations('reading.topicPicker');
  const label = useTopicLabel();
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Card className="flex flex-col gap-4" data-testid="topic-picker">
      <div className="flex flex-col gap-1">
        <CardTitle>{t('title')}</CardTitle>
        <CardText>{t('text')}</CardText>
      </div>
      <ChipGroup
        label={t('label')}
        value={picked}
        options={topics.map((id) => ({ value: id, label: label(id) }))}
        onChange={setPicked}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          onClick={() => onDone(picked)}
          disabled={picked.length === 0}
          data-testid="topic-picker-done"
        >
          {t('done')}
        </Button>
        <Button variant="secondary" onClick={() => onDone([])} data-testid="topic-picker-skip">
          {t('skip')}
        </Button>
      </div>
    </Card>
  );
}
