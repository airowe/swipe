# Phone tests still to run

Everything below has been verified on the iPhone 18 Pro simulator and was run
in order on a real iPhone (iPhone 16 Pro, iOS 27.3, Expo Go, LAN mode) on
2026-12-18; all 22 steps passed. The voice step used real speech on the phone
and the silent clip returned whisper sound annotations, which led to the
sound-annotation fixes in `cleanTranscript`.

## Setup

1. On the Mac, run `npm run server:phone` (LAN mode) and `npx expo start --lan` in `example/`, on a Wi-Fi network you trust.
2. Open the project in Expo Go on the phone (scan the QR code) and wait for **Swipe Shop** to load.
3. Tap **Swipe**, tap a product card, and confirm the chat panel opens at the top with **Photo**, **Camera**, the text box and **Send**.

## Chat

4. Type `make it plain and cramped` and tap **Send**. Confirm a one-line plan appears in the chat and four versions appear with **first in X.Xs** in the swipe bar.
5. Type `like 2 but darker` in the chat strip above the swipe bar and tap **Send**. Confirm the plan mentions version 2 and the versions are darker.
6. Type a genuinely unclear request (for example `do something nice`) and confirm the agent replies with one question instead of four versions.
7. Swipe through the versions and confirm **Keep** shows the diff sheet and writes `example/src/components/ProductCard.tsx`; then restore the file (`git checkout example/src/components/ProductCard.tsx`).

## Image attach and design overlay

8. Tap **Photo**, allow photo-library access, and pick an image. Confirm the thumbnail appears under **Reference image**, the overlay is drawn over the selected card fitted to its width, and it does not spill onto other cards.
9. Drag the opacity slider and confirm the percentage and overlay opacity change; tap **Hide overlay** and **Show overlay** and confirm the overlay hides and returns.
10. Tap **Camera**, allow camera access, take a photo, and confirm it attaches and shows as the reference image.
11. Tap **Match this**. Confirm the plan mentions the reference image and four versions appear while the overlay stays visible for comparison.
12. Remove the image with the × button and confirm the overlay disappears.

## Voice

13. Tap **Mic**, allow microphone access, say `make the card warmer and add a soft shadow`, then tap **Stop**. Confirm the transcript appears in the chat box within a few seconds, is editable, and **Send** becomes enabled.
14. Confirm the Mac server logs `[swipe] whisper: transcribe=...ms model=...` for the request, and note the time shown in the panel (`Transcribed in X.Xs`).
15. Record a short silent clip and confirm the panel says **No speech detected — try again.** and the chat box is not filled.
16. Stop the server, restart it with `SWIPE_WHISPER_CLI=/nonexistent npm run server:phone`, record and stop, and confirm the panel shows the clear `whisper-cli` missing message. Restart normally afterwards.

## Links

17. Paste `https://example.com` in the chat and tap **Send**. Confirm a screenshot attaches as the reference image with the overlay, and the panel says the screenshot is attached.
18. Tap **Match this** and confirm the plan or question mentions the image.
19. Paste `make the card match the style of https://tailwindcss.com` and tap **Send**. Confirm the screenshot attaches and the request is sent with it.
20. Paste `http://192.168.1.1` and tap **Send**; confirm **Local and private addresses are not allowed.** Paste `ftp://example.com` and confirm **Only http:// and https:// links are supported.**
21. Restart the server with `SWIPE_CHROME_PATH=/nonexistent npm run server:phone` (or rename Chrome), paste `https://example.com`, and confirm the clear Google Chrome missing message. Restart normally afterwards.

## Timings with an image attached

22. With an image attached, run 5 requests (one **Send** plus four **More like this** taps) on ProductCard. Record **first in X.Xs** from the swipe bar for each, and note the model for every Nexus call from the Mac server log (`[swipe] nexus <label>: ... model=<model>`). Add the table to the README.
