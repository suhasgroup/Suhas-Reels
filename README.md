# Suhas-Reels
Makes a vertical short video from the latest daily post and sends it to TikTok and YouTube through Buffer, twice a day (morning and evening, Dhaka time; the workflow retries through each window and posts only once per window).

- TikTok: published automatically.
- YouTube: Buffer's free plan cannot auto-publish. The Buffer phone app (signed in) shows a notification; tap it to publish.
- Publisher: Supabase edge function `aitech-reels` (source copy in `supabase/`).
- To stop: disable the "Daily short videos" workflow in the Actions tab.

No keys are stored here; the publisher checks GitHub's signed run identity.
