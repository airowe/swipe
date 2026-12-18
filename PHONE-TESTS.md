# Phone tests still to run

The steps below match the bottom strip + pull-up sheet UI from UX rework batch 1
and the Adjust mode from batch 2. Both have been verified on the iPhone 18 Pro
simulator; the earlier panel/bar walkthrough was run on a real iPhone (iPhone 16
Pro, iOS 27.3, Expo Go, LAN mode) on 2026-12-18 and the steps below still need a
physical-phone pass.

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

## Adjust mode

The Adjust UI below was verified on the iPhone 18 Pro simulator; it has not yet
been run on a physical phone. The example app's `TagRow` component renders its
children with `.map()`, so it exercises the unsupported-reorder message.

23. Tap **Swipe**, tap a product card, and tap **Adjust** in the sheet. Confirm the sheet switches to the Adjust tabs **Color | Size | Reorder**, the selected card stays fully visible above the sheet, and **Reset** and **Keep** are disabled until something changes.
24. On **Color**, confirm there is a chip for each color the card's styles use (`Background · #FFFFFF`, `Text · #111827`, `Text · #4B5563`, `Accent · #E5E7EB`). Pick **Background**, tap or drag on the wheel and confirm the card's background changes live while the wheel thumb, hex value and chip label follow. Drag **Brightness** and confirm the color darkens or lightens live.
25. Pick the **Text · #111827** chip and pick a new color. Confirm both the product name and the price change together (they share one color). Pick **Accent**, pick a color, and confirm the card border changes.
26. Open **Size**. Confirm **Padding**, **Gap** and **Corner radius** sliders start at the card's values (16, 10, 12) and dragging each changes the card live. Confirm the **Width** and **Height** readouts follow the card's measured size.
27. Drag the **↔** handle on the right edge of the selection outline and confirm the card's width follows the finger live; drag the **↕** handle on the bottom edge and confirm its height follows live. Confirm the handles stay on the outline after the card resizes.
28. Open **Reorder**. Confirm the three rows **View · topRow**, **Text · blurb**, **View · bottomRow**. Long-press **View · bottomRow** until it lifts, drag it above the first row, and release. Confirm the card now shows the price row first and the row list shows the new order. Confirm a quick drag without the long press does not reorder.
29. Tap **Keep**. Confirm the diff is not shown, **Kept** `src/components/ProductCard.tsx` appears with **View diff** and **Done**, and **View diff** shows only the edited lines (color values, width/padding and the moved JSX children). Confirm `example/src/components/ProductCard.tsx` changed, then restore it with `git checkout example/src/components/ProductCard.tsx`.
30. Repeat a color and a slider change and tap **Reset**; confirm the card and sliders return to their original values and **Reset**/**Keep** disable again. Repeat a change and tap **Discard**; confirm the panel closes, the card is unchanged and the file was not written.
31. With an Adjust change previewed, tap **Ask**; confirm the card returns to its original look and the chat controls are back. Switch to **Adjust** while versions are showing and confirm the versions are discarded.
32. Tap the tag row (`New in`, `Small batch`, `Gift ready`), open **Adjust → Reorder**, and confirm it says `Reordering isn't supported here — these children are rendered from data (map).` No rows are shown.
