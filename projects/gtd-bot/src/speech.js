const EXT = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/mp4': 'mp4' };

// Розшифровка голосових через ElevenLabs Speech-to-Text (замість Gemini).
export async function transcribe(env, { bytes, mime }) {
  const form = new FormData();
  form.append('model_id', 'scribe_v1');
  form.append('file', new Blob([bytes], { type: mime }), `audio.${EXT[mime] || 'ogg'}`);
  const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: { 'xi-api-key': env.ELEVENLABS_KEY },
    body: form,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${j.detail?.message || JSON.stringify(j.detail) || ''}`);
  return (j.text || '').trim();
}
