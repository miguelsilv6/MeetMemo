import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '../services/api';
import type { SpeakerMapping, Transcript } from '../types/api';
import type { SetError, SetTranscriptWithColors } from '../types/ui';

/**
 * Custom hook for manual speaker name editing. Speakers are only ever renamed
 * by the user; nothing assigns names automatically. The editor can also be
 * opened before another step (the AI summary): that step then follows once
 * the names are saved, or when the user goes on without changing them.
 * `onRenamed` hears of each saved rename (e.g. to keep the undo history in step).
 */
export default function useSpeakerManagement(
  jobId: string | null,
  transcript: Transcript | null,
  setTranscriptWithColors: SetTranscriptWithColors,
  setError: SetError,
  onRenamed?: (mapping: SpeakerMapping) => void
) {
  const { t } = useTranslation();
  const [editingSpeakers, setEditingSpeakers] = useState<SpeakerMapping>({});
  const [showEditSpeakersModal, setShowEditSpeakersModal] = useState(false);
  // Whose name the editor opens on, when it was opened from a name.
  const [focusedSpeaker, setFocusedSpeaker] = useState<string | undefined>();
  // The step waiting for the names, when the editor was opened before one.
  const nextStepRef = useRef<(() => void) | null>(null);
  const [beforeNextStep, setBeforeNextStep] = useState(false);

  // Open edit speakers modal, on a speaker's name if given
  const handleEditSpeakers = (speaker?: string) => {
    nextStepRef.current = null;
    setBeforeNextStep(false);
    openEditor(speaker);
  };

  // Ask for the speakers' names before `next` (it runs after saving or skipping).
  const askSpeakerNamesBefore = (next: () => void) => {
    if (!openEditor()) {
      next();
      return;
    }
    nextStepRef.current = next;
    setBeforeNextStep(true);
  };

  const runNextStep = () => {
    const next = nextStepRef.current;
    nextStepRef.current = null;
    setBeforeNextStep(false);
    next?.();
  };

  // Go on to the waiting step without renaming anyone.
  const handleSkipSpeakers = () => {
    setShowEditSpeakersModal(false);
    runNextStep();
  };

  // Close the editor without saving: the waiting step does not run.
  const handleCancelEditSpeakers = () => {
    nextStepRef.current = null;
    setBeforeNextStep(false);
    setShowEditSpeakersModal(false);
  };

  // Fill the editor with the transcript's speakers and show it; false if there are none.
  const openEditor = (speaker?: string): boolean => {
    if (!transcript?.segments) return false;

    // Get unique speakers
    const speakers = [...new Set(transcript.segments.map((s) => s.speaker))];
    const speakerMap: SpeakerMapping = {};
    speakers.forEach((speaker) => {
      speakerMap[speaker] = speaker;
    });

    setEditingSpeakers(speakerMap);
    setFocusedSpeaker(speaker);
    setShowEditSpeakersModal(true);
    return true;
  };

  // Save speaker names
  const handleSaveSpeakers = async () => {
    if (!jobId || !transcript) return;

    try {
      setError(null);

      // Call backend API to persist speaker name changes
      await api.updateSpeakers(jobId, editingSpeakers);

      // Update speaker names in the local transcript state
      const updatedSegments = (transcript.segments ?? []).map((segment) => ({
        ...segment,
        speaker: editingSpeakers[segment.speaker] || segment.speaker,
      }));

      // The channels of a call transcribed per channel show the new names too
      // (the server keeps their label and updates their display name the same way).
      const detection = transcript.language_detection;
      const channels = detection?.channels?.map((channel) => {
        const current = channel.display_name ?? channel.speaker;
        const renamed = editingSpeakers[current];
        return renamed && renamed !== current ? { ...channel, display_name: renamed } : channel;
      });

      setTranscriptWithColors({
        ...transcript,
        segments: updatedSegments,
        ...(detection && channels ? { language_detection: { ...detection, channels } } : {}),
      });
      onRenamed?.(editingSpeakers);
      setShowEditSpeakersModal(false);
      runNextStep();
    } catch (err) {
      setError((err as Error).message || t('errors.updateSpeakers'));
    }
  };

  return {
    editingSpeakers,
    setEditingSpeakers,
    focusedSpeaker,
    showEditSpeakersModal,
    setShowEditSpeakersModal,
    handleEditSpeakers,
    handleSaveSpeakers,
    askSpeakerNamesBefore,
    beforeNextStep,
    handleSkipSpeakers,
    handleCancelEditSpeakers,
  };
}
