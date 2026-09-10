
my device id 00008150-001114AE11EB401C

npx expo run:ios --device 00008150-001114AE11EB401C

npm run supabase:start
npx supabase migration up
cd mobile
npx expo run:ios --device 00008150-001114AE11EB401C

npx supabase functions serve transcribe-audio \
    --env-file supabase/.env.local