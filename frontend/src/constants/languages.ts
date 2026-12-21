// The languages Whisper knows (its codes), named and sorted in Portuguese.

export interface WhisperLanguage {
  code: string | null;
  name: string;
}

const CODES =
  'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(
    ' '
  );

const names = new Intl.DisplayNames('pt-PT', { type: 'language' });

/** Whisper's language code (e.g. `pt`) as its name (`Português`); an unknown code stays as it is. */
export function getLanguageName(code: string | null | undefined): string {
  if (!code) return 'Desconhecido';
  if (!CODES.includes(code)) return code;
  // Whisper's code for Javanese is the old one.
  const name = names.of(code === 'jw' ? 'jv' : code) ?? code;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const WHISPER_LANGUAGES: WhisperLanguage[] = [
  { code: null, name: 'Deteção automática' },
  ...CODES.map((code) => ({ code, name: getLanguageName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, 'pt')
  ),
];
