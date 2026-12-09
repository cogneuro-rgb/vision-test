# Vision Test (web app)

**Run it:** https://cogneuro-rgb.github.io/vision-test/

Three vision tests that run in the browser, with a patient form, a printable report (PNG) and data export (CSV).
All data stay on the device; nothing is uploaded.

| Test | Device | Method | Result |
|---|---|---|---|
| **Visual acuity** | phone, tablet, computer | Tumbling E or Landolt C, crowding bars, sized for the calibrated screen and viewing distance (40 cm – 8 m); fast single-optotype descent, then 5 per line (pass ≥ 3) | logMAR letter score, Snellen 6/ and 20/, decimal |
| **Colour vision** | phone, tablet, computer | 12 generated dot plates: demonstration, red–green on the protan and deutan confusion lines at 3 strengths, 2 protan/deutan classification plates, 3 blue–yellow (tritan) plates | normal / red–green (protan or deutan, mild–severe) / blue–yellow / combined (acquired pattern) |
| **Visual field** | laptop or desktop only | 24-2 grid on a flat screen, Goldmann III-size stimuli, blind-spot fixation monitoring, false-negative catch trials, false positives from every press without a flash (blank catch trials, presses between flashes, presses < 150 ms after onset; double clicks ignored, response window adapted to the patient); threshold-related screening or 4-2 dB threshold | field map, hemianopic / quadrantic / altitudinal pattern, reliability indices |

**Install:** iPhone – open the link in Safari → Share → *Add to Home Screen*. Android – Chrome → ⋮ → *Install app*. Computer – open the link (Chrome/Edge can install it from the address bar).

**Before testing:** calibrate the screen once per device with a bank/ID card (85.6 mm), and measure the viewing distance.

Methods were informed by open projects: [processing-ishihara-plate](https://github.com/rpigu-i/processing-ishihara-plate) (dot plates),
[iOculist](https://github.com/ProjectBarks/iOculist) and [Optimystic Visual Acuity](https://github.com/nayanbhatia311/optimystic-visual-acuity) (phone acuity testing, optotype sizing),
and [EyesCream](https://www.eyesage.org/) (computer campimetry with fixation control). No code or images were copied; plates are generated anew each time.

Screening / research tool. Not a certified medical device. Screen colours and brightness are not calibrated; abnormal results need clinical confirmation.
