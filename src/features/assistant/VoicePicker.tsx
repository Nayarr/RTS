import { useState } from 'react';
import { chosenVoiceName, saveVoiceName, voiceLabel } from './speech';
import { useFrenchVoices } from './use-french-voices';

/** Choix de la voix du navigateur (la voix Azure, elle, est la même pour tous). */
export function VoicePicker({ onPick }: { onPick: () => void }) {
  const voices = useFrenchVoices();
  const [name, setName] = useState(chosenVoiceName);
  if (voices.length < 2) return null;
  return (
    <select
      className="composer-voice"
      aria-label="Voix de lecture"
      value={voices.some((voice) => voice.name === name) ? name : ''}
      onChange={(event) => {
        setName(event.target.value);
        saveVoiceName(event.target.value);
        onPick();
      }}
    >
      <option value="">Voix la plus naturelle</option>
      {voices.map((voice) => (
        <option key={voice.name} value={voice.name}>
          {voiceLabel(voice)}
        </option>
      ))}
    </select>
  );
}
