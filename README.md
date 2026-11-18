# Shumi Book Studio

Run `npm install` after copying the source to a new computer, then `Start-Shumi.cmd` and open http://127.0.0.1:4317. Node 22+ and Python with Pillow/reportlab are required; this computer has them.

1. Choose the Tanakh or Christian collection and a story.
2. Generate an AI manuscript or a planning outline.
3. Open Character studio and generate the visual reference sheet.
4. Generate each scene from that image reference. Choose draft or print-target resolution.
5. Edit the manuscript, page layers, typography, colors, opacity and image adjustments. Save changes.
6. Enter author, imprint, description and keyword candidates. Record actual editorial reviews.
7. Export a review ZIP, or run the stricter print-file check. Review files in KDP Previewer and order a physical proof before publishing.

For the local server, the API key lives in the workspace `.env.local`, two folders above this app, under `OPENAI_API_KEY`. The Sites edition uses each signed-in visitor's own key, held in tab memory and sent over HTTPS only for their requests. It is not saved in browser storage, books or the database. Each generation may incur OpenAI charges. The app does not publish or submit books to Amazon.

Keyboard controls: Delete/Backspace removes the selected text or shape. Ctrl+Z undoes, Ctrl+Shift+Z redoes, Ctrl+C/V copies/pastes a layer, and Ctrl+S saves. Left/right arrows navigate pages when you are not typing. Use Open book for two-page spreads. Right-click a layer for editing actions. Image changes support typed instructions, optional brush masks, non-destructive adjustments and restorable original versions. AI suggestions populate editable drafts before use.

The Sites Worker uses D1 for private per-user books and R2 for artwork. `npm run build` produces the hosted bundle. Browser exports flatten text and transparency at 300 DPI, preserving editable source JSON. Public access to the application does not make users' book records public. Local books are not automatically migrated to the hosted library.

This is a functional publishing prototype and an extensible starting point for a larger platform. It does not claim Photoshop feature parity, PDF/X certification, professional color soft proofing or complete enterprise workflow. Editable JSON and source images are retained alongside flattened PDF exports. Catalogue stories, references, art and keyword candidates require human review.

See the full blueprint in the app, or open `Shumi-Publishing-Blueprint.pdf` in the parent outputs folder.
