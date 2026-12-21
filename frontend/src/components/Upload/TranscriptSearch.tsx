import { useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Card, Form } from '@govtechsg/sgds-react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';
import type { SearchResponse, SearchResult } from '../../types/api';
import { formatTime } from '../../utils/timeFormat';

interface TranscriptSearchProps {
  /** Open the audio's transcript, at `time` (seconds) when a line was chosen. */
  onOpen: (result: SearchResult, time?: number) => void;
}

/** Look for a text in every transcript, the inquiries' included. */
export default function TranscriptSearch({ onOpen }: TranscriptSearchProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      setFound(await api.searchTranscripts(query.trim()));
    } catch (err) {
      setFound(null);
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  return (
    <Card className="mt-4">
      <Card.Body>
        <Form onSubmit={handleSubmit} role="search" className="d-flex gap-2">
          <Form.Control
            type="search"
            value={query}
            maxLength={200}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setFound(null);
            }}
          />
          <Button
            type="submit"
            className="d-inline-flex align-items-center gap-1"
            disabled={searching || query.trim().length < 2}
          >
            <Search size={16} aria-hidden="true" />
            {t('search.button')}
          </Button>
        </Form>
        {error && (
          <Alert show variant="danger" className="mt-3 mb-0">
            {error}
          </Alert>
        )}
        <div role="status" className={found ? 'small text-muted mt-3' : ''}>
          {found &&
            (found.results.length
              ? t(found.more ? 'search.countMore' : 'search.count', {
                  count: found.results.length,
                })
              : t('search.none'))}
        </div>
        {found?.results.map((result) => (
          <section key={result.uuid} className="border-top pt-2 mt-2">
            <Button
              variant="link"
              className="p-0 text-start fw-medium text-break"
              onClick={() => onOpen(result)}
            >
              {result.file_name}
            </Button>
            {result.project_name && (
              <span className="small text-muted"> · {result.project_name}</span>
            )}
            {result.lines.map((line, i) => (
              <button
                key={i}
                type="button"
                className="btn btn-sm d-block w-100 text-start text-break"
                title={t('search.openLine')}
                onClick={() => onOpen(result, line.start)}
              >
                <span className="text-muted">{formatTime(line.start)}</span>{' '}
                <strong>{line.speaker}:</strong> {line.text}
              </button>
            ))}
            {result.line_count > result.lines.length && (
              <div className="small text-muted ps-2">
                {t('search.moreLines', { count: result.line_count - result.lines.length })}
              </div>
            )}
          </section>
        ))}
      </Card.Body>
    </Card>
  );
}
