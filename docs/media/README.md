# Demo videos

The videos show a real browser session against the working local PostgreSQL backend, using synthetic school-project records. They cover accountant login, master data, an agreement, payments/TDS, a receipt, a transfer, validated Excel import, payment linking, frozen CA handover, correction history and MD read-only access after reload.

[![Open the demo with calm background music](demo-poster.png)](https://github.com/dharmateja03/Raam-Crm/raw/refs/heads/main/docs/media/raam-ledger-phase1-with-music.mp4)

| Version | Download |
| --- | --- |
| Calm piano-and-synth background music | [MP4 with music](raam-ledger-phase1-with-music.mp4) |
| Original silent browser walkthrough | [Silent MP4](raam-ledger-phase1-walkthrough.mp4) |

Both videos are 222.6 seconds, 1920 x 1080 at 30 fps, with fifteen navigation chapters. View full-screen to read the interface. If GitHub displays a file page, choose its download/raw option.

The music version has gentle opening/closing fades and crossfaded repeats. Automatic audio measurement reports -23 LUFS, a -9.4 dBTP true peak and no clipping. A complete picture comparison with the silent version reports SSIM 1.000000. The verification JSON files are included beside the videos.

Final saved figures in the walkthrough are 60000 rupees paid, 40000 still owed and 200000 received. The original CA export remains unchanged after the correction. See the [actual workbooks and database verification](../walkthrough-files/README.md). The demonstration does not establish live hosted Supabase/Vercel configuration.

[Project README](../../README.md) | [Screenshots](../SCREENSHOTS.md) | [Database ERD](../diagrams/README.md)
