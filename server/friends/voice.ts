// The recordings a phone can make, and the file ending each is kept under.
export const VOICE_TYPES: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
};

/** "audio/webm;codecs=opus" → "audio/webm", or null for anything else. */
export function voiceType(mimetype: string): string | null {
  const type = mimetype.split(";")[0].trim();
  return VOICE_TYPES[type] ? type : null;
}
