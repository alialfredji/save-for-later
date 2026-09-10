import { enrichYouTubeUrl } from '../lib/capture/youtube/index.mjs';

const links = [
  'https://www.youtube.com/watch?v=2Xiljy4xzbc',
  'https://www.youtube.com/shorts/GolBkTYpHJo',
  'https://youtube.com/post/Ugkxa-p54YTQ_wRftrCOOUSYSMwGjwElnXi1?si=EM-KoP-dVlT7R1B8',
  'https://youtube.com/post/Ugkxx4vJhYTliHKiz3XG2JAqfixLxOnqVIa6?si=sVBU6dLBEua2Q7V6',
  'https://youtube.com/post/UgkxTP-STltACBYAWt6jwFUIvENJGfN93yha?si=NBt1CCoCJGI3o-sA',
];

let failures = 0;

for (const url of links) {
  try {
    const result = await enrichYouTubeUrl(url);
    const relatedItems = [];
    for (const relation of (result.relations || []).slice(0, 3)) {
      const child = await enrichYouTubeUrl(relation.canonicalUrl);
      relatedItems.push({
        title: child.content?.title,
        transcript: child.transcript?.state,
        transcriptCharacters: child.transcript?.text?.length || 0,
      });
    }
    console.log(
      JSON.stringify({
        ok: true,
        url,
        identity: result.identity,
        title: result.content?.title,
        author: result.content?.author,
        bodyCharacters: result.content?.body?.length || 0,
        media: result.media?.length || 0,
        transcript: result.transcript?.state,
        transcriptReason: result.transcript?.reason,
        transcriptError: result.transcript?.error,
        transcriptCharacters: result.transcript?.text?.length || 0,
        relations: result.relations?.length || 0,
        relatedItems,
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(JSON.stringify({ ok: false, url, error: error.message }));
  }
}

if (failures > 0) {
  process.exitCode = 1;
}
