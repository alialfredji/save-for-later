const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Origin": "*",
};

const maxAudioBytes = 25 * 1024 * 1024;

function jsonResponse(body: object, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const groqApiKey = Deno.env.get("GROQ_API_KEY");

  if (!authorization || !supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: authorization,
    },
  });

  if (!userResponse.ok) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  if (!groqApiKey) {
    return jsonResponse(
      { error: "Cloud transcription is not configured." },
      503,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: "Invalid audio upload." }, 400);
  }

  const audio = formData.get("file");

  const hasAudioExtension =
    audio instanceof File &&
    /\.(aac|flac|m4a|mp3|mp4|mpeg|mpga|ogg|wav|webm)$/i.test(audio.name);

  if (
    !(audio instanceof File) ||
    (!audio.type.startsWith("audio/") && !hasAudioExtension)
  ) {
    return jsonResponse({ error: "An audio file is required." }, 400);
  }

  if (audio.size === 0 || audio.size > maxAudioBytes) {
    return jsonResponse(
      { error: "Recording must be between 1 byte and 25 MB." },
      413,
    );
  }

  const groqFormData = new FormData();
  groqFormData.append("file", audio, "recording.m4a");
  groqFormData.append("model", "whisper-large-v3-turbo");
  groqFormData.append("response_format", "json");

  try {
    const groqResponse = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${groqApiKey}` },
        body: groqFormData,
      },
    );

    if (!groqResponse.ok) {
      console.error("Groq transcription failed", groqResponse.status);
      return jsonResponse({ error: "Cloud transcription failed." }, 502);
    }

    const result = await groqResponse.json();
    return jsonResponse({
      text: typeof result.text === "string" ? result.text : "",
    });
  } catch (error) {
    console.error("Groq transcription request failed", error);
    return jsonResponse({ error: "Cloud transcription is unavailable." }, 502);
  }
});
