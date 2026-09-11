
https://groq.com/

supabase prod project: https://supabase.com/dashboard/project/mnhjgdlkyngkwdhlqact



my device id 00008150-001114AE11EB401C

npx expo run:ios --device 00008150-001114AE11EB401C

npm run supabase:start
npx supabase migration up
cd mobile
npx expo run:ios --device 00008150-001114AE11EB401C

npx supabase functions serve transcribe-audio \
    --env-file supabase/.env.local


Want to create MCP server to fetch notes
Want to create chrome extension to save items I find online. 
Allow to add image to note?

How do I sync with supabase now? So I use the data existing there.

Make sure to do a final security audit before we do anything.