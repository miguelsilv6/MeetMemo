import { useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Alert, Modal, Button, Form } from '@govtechsg/sgds-react';
import { Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SpeakerMapping } from '../../types/api';

interface EditSpeakersModalProps {
  show: boolean;
  onHide: () => void;
  editingSpeakers: SpeakerMapping;
  setEditingSpeakers: Dispatch<SetStateAction<SpeakerMapping>>;
  /** The speaker whose name is selected when it opens. */
  focusedSpeaker?: string;
  handleSaveSpeakers: () => void;
  /** Opened before the AI summary: says so, and offers to go on without renaming. */
  beforeSummary?: boolean;
  /** Go on to the summary without renaming anyone. */
  onSkip?: () => void;
}

/**
 * Lets the user rename each speaker label by hand. Before an AI summary it
 * explains that the summary uses these names.
 */
export default function EditSpeakersModal({
  show,
  onHide,
  editingSpeakers,
  setEditingSpeakers,
  focusedSpeaker,
  handleSaveSpeakers,
  beforeSummary = false,
  onSkip,
}: EditSpeakersModalProps) {
  const { t } = useTranslation();
  const focusedInput = useRef<HTMLInputElement>(null);
  // Once open: the dialog takes the focus itself while opening.
  const selectFocused = () => {
    focusedInput.current?.focus();
    focusedInput.current?.select();
  };

  return (
    <Modal show={show} onHide={onHide} onEntered={selectFocused} size="lg">
      <Modal.Header closeButton>
        <Modal.Title>
          <Users size={20} className="me-2" />
          {t('modals.editSpeakers.title')}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {beforeSummary && (
          <Alert show variant="info" className="mb-3" data-testid="names-before-summary">
            {t('modals.editSpeakers.beforeSummary')}
          </Alert>
        )}
        <div className="mb-4">
          <p className="text-muted mb-2">{t('modals.editSpeakers.description')}</p>
          <p className="text-muted small mb-2">{t('modals.editSpeakers.tip')}</p>
        </div>

        <h6 className="mb-3">{t('modals.editSpeakers.speakerNames')}</h6>
        {Object.keys(editingSpeakers).map((speaker) => (
          <Form.Group key={speaker} className="mb-3" controlId={`speaker-name-${speaker}`}>
            <Form.Label>{speaker}</Form.Label>
            <Form.Control
              type="text"
              ref={speaker === focusedSpeaker ? focusedInput : undefined}
              value={editingSpeakers[speaker]}
              onChange={(e) =>
                setEditingSpeakers({
                  ...editingSpeakers,
                  [speaker]: e.target.value,
                })
              }
              placeholder={t('modals.editSpeakers.namePlaceholder')}
            />
          </Form.Group>
        ))}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onHide}>
          {t('common.cancel')}
        </Button>
        {beforeSummary && onSkip && (
          <Button variant="outline-secondary" onClick={onSkip}>
            {t('modals.editSpeakers.skip')}
          </Button>
        )}
        <Button variant="primary" onClick={handleSaveSpeakers}>
          {beforeSummary ? t('modals.editSpeakers.saveAndSummarize') : t('common.save')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
