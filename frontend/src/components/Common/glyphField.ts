// Pure parts of the glyph background: the words, how they are laid out, and
// how bright the light sources make each one. Kept apart from the canvas so
// they can be tested.

/** Portuguese words about the work the application does. */
export const GLYPH_WORDS = [
  'escuta',
  'chamada',
  'áudio',
  'voz',
  'transcrição',
  'inquérito',
  'prova',
  'registo',
  'interceção',
  'alvo',
  'sinal',
  'resumo',
  'relatório',
  'diálogo',
  'silêncio',
  'fala',
  'nota',
  'controlo',
  'análise',
  'tempo',
  'canal',
  'evidência',
  'conversa',
  'ouvir',
  'palavra',
  'frase',
  'interlocutor',
  'origem',
  'destino',
  'duração',
  'idioma',
  'tradução',
  'segmento',
  'gravação',
  'auto',
  'diligência',
  'facto',
  'testemunho',
  'mensagem',
  'número',
];

export interface GlyphWord {
  x: number;
  y: number;
  text: string;
}

/** One word, picked at random. */
export function randomWord(random: () => number = Math.random): string {
  return GLYPH_WORDS[Math.floor(random() * GLYPH_WORDS.length)];
}

/**
 * Rows of words filling width × height: each row starts a little offset, so
 * the columns don't line up, and words are spaced by one character.
 */
export function layoutWords(
  width: number,
  height: number,
  fontSize: number,
  random: () => number = Math.random
): GlyphWord[] {
  const charWidth = fontSize * 0.6; // monospace advance
  const lineHeight = Math.round(fontSize * 1.7);
  const words: GlyphWord[] = [];
  for (let y = lineHeight; y < height + lineHeight; y += lineHeight) {
    let x = -random() * charWidth * 8;
    while (x < width) {
      const text = randomWord(random);
      words.push({ x, y, text });
      x += (text.length + 1) * charWidth;
    }
  }
  return words;
}

/**
 * A click's wave at `age` seconds and `distance` px from where it started:
 * a ring that spreads fast then slower (about 140px in 0.3s, 330px in 1s),
 * sharp on its outer edge, fading inward, and gone within 4s.
 */
export function waveIntensity(distance: number, age: number): number {
  if (age < 0 || age > 4) return 0;
  const radius = (330 * (1 - Math.exp(-age * 1.12))) / (1 - Math.exp(-1.12));
  const behind = radius - distance;
  if (behind < 0) return 0; // outside the ring
  const fade = Math.max(0, 1 - age / 4);
  return Math.max(0, 1 - behind / 90) * fade;
}

/** A soft glow centred `distance` px away, of the given radius: 1 at its centre, 0 at its edge. */
export function glowIntensity(distance: number, radius: number): number {
  if (distance >= radius) return 0;
  const t = 1 - distance / radius;
  return t * t;
}
