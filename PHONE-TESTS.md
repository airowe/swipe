# Phone tests still to run

The steps below match the bottom strip + pull-up sheet UI from UX rework batch 1.
That UI has been verified on the iPhone 18 Pro simulator; the earlier panel/bar
walkthrough was run on a real iPhone (iPhone 16 Pro, iOS 27.3, Expo Go, LAN
mode) on 2026-12-18 and the steps below still need a physical-phone pass.

## Setup

1. On the Mac, run `npm run server:phone` (LAN mode) and `npx expo start --lan` in `example/`, on a Wi-Fi network you trust.
2. Open the project in Expo Go on the phone (scan the QR code) and wait for **Swipe Shop** to load.
3. Tap **Swipe**, tap a product card, and confirm the pull-up sheet opens at the bottom with the **Type | Speak | Image | Link** switcher, the text box and **Send**, and only Type's controls visible. Tap each mode and confirm one mode's controls show at a time: Speak has **Start recording**, Image has **Photo** and **Camera**, Link has the link box and **Send**.

## Chat

4. Type `make it plain and cramped` and tap **Send**. Confirm a one-line plan appears in the chat, the sheet collapses to a **Chat** handle, and the fixed-height strip appears at the bottom with large **‹** and **›** targets, `4 of 4 · <version name>`, **first in X.Xs**, **More like this**, **Discard** and **Keep**. Confirm the strip keeps the same height while versions stream and after they finish.
5. Pull up the sheet (tap **Chat** or drag the handle up), type `like 2 but darker` in Type mode and tap **Send**. Confirm the plan mentions version 2 and the versions are darker.
6. Type a genuinely unclear request (for example `do something nice`) and confirm the agent replies with one question instead of four versions; the sheet stays open.
7. Swipe left or right anywhere on the strip (or use the arrows) to move through versions; tap **Keep** and confirm the diff is not shown — the screen shows **Kept** `src/components/ProductCard.tsx` with **View diff** and **Done**. Tap **View diff** to open the diff on demand, **Close** to go back, and **Done** to dismiss; confirm `example/src/components/ProductCard.tsx` was written, then restore the file (`git checkout example/src/components/ProductCard.tsx`).

## Image attach and design overlay

8. Tap **Image**, then **Photo**, allow photo-library access, and pick an image. If the image's shape is within 25% of the card's, confirm the thumbnail appears under **Reference image**, the overlay is drawn over the selected card fitted to its width and does not spill onto other cards, with **Hide overlay**, the opacity slider and **Match this**. If the image is a different shape, confirm no overlay is drawn and the sheet asks `This image has a different shape from ProductCard. What should I take from it?` with **Colors**, **Layout**, **Typography** and **Everything**.
9. With the overlay offered, drag the opacity slider and confirm the percentage and overlay opacity change; tap **Hide overlay** and **Show overlay** and confirm the overlay hides and returns.
10. Tap **Camera** in Image mode, allow camera access, take a photo, and confirm it attaches and shows as the reference image (overlay when the shape is close, the four choices when it is not).
11. If the four choices are shown, pick one (for example **Colors**) and confirm **Match this** becomes enabled. Tap **Match this**. Confirm the plan mentions the reference image and four versions appear while the overlay stays visible for comparison; when a choice was picked, confirm the chat shows it sent with the request (for example `Take the colors from the reference image. Match this reference image`).
12. Remove the image with the × button and confirm the overlay or four-choice question disappears.

## Voice

13. Tap **Speak**, tap **Start recording**, allow microphone access, say `make the card warmer and add a soft shadow`, then tap **Stop recording**. Confirm the mode switches to **Type** with the transcript in the chat box within a few seconds, editable, and **Send** becomes enabled.
14. Confirm the Mac server logs `[swipe] whisper: transcribe=...ms model=...` for the request, and note the time shown in the panel (`Transcribed in X.Xs`).
15. Record a short silent clip in **Speak** mode and confirm the panel says **No speech detected — try again.** and the chat box is not filled (the sheet stays on Speak).
16. Stop the server, restart it with `SWIPE_WHISPER_CLI=/nonexistent npm run server:phone`, record and stop in **Speak** mode, and confirm the panel shows the clear `whisper-cli` missing message. Restart normally afterwards.

## Links

17. Tap **Link**, paste `https://example.com` in the link box and tap **Send**. Confirm a screenshot attaches as the reference image (overlay when its shape is within 25% of the card's, the four choices otherwise), and the panel says `Screenshot attached — add a message or tap Match this`.
18. If the four choices are shown, pick one; tap **Match this** and confirm the plan or question mentions the image.
19. In **Type** mode paste `make the card match the style of https://tailwindcss.com` and tap **Send** (or use **Link** mode). Confirm the screenshot attaches and the request is sent with it.
20. In **Link** mode paste `http://192.168.1.1` and tap **Send**; confirm **Local and private addresses are not allowed.** Paste `ftp://example.com` and tap **Send** and confirm **Only http:// and https:// links are supported.**
21. Restart the server with `SWIPE_CHROME_PATH=/nonexistent npm run server:phone` (or rename Chrome), paste `https://example.com`, and confirm the clear Google Chrome missing message. Restart normally afterwards.

## Timings with an image attached

22. With an image attached, run 5 requests (one **Send** plus four **More like this** taps) on ProductCard. Record **first in X.Xs** from the strip for each, and note the model for every Nexus call from the Mac server log (`[swipe] nexus <label>: ... model=<model>`). Add the table to the README.
