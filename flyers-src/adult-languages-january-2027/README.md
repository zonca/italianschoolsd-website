# January 2027 adult languages flyer, source

Italian (full January-May 2027 timetable), Beginner German and Beginner
Spanish for adults on one 4:5 flyer, with colored location chips (Kearny Mesa
green, Encinitas purple, online blue, as on the website class cards) and a QR
code to `/adults/`, which links to all three languages. No prices. Published at:

- https://www.italianschoolsd.com/flyers/adult-languages-january-2027.png
- https://www.italianschoolsd.com/flyers/adult-languages-january-2027.pdf

## Files

- `flyer.html` is the rendered flyer, self-contained: logo, flags and QR code
  are embedded as data URIs. It is generated, not hand-edited.
- `build.sh` (with `build.js`) renders `flyer.html` to the PNG and a one-page
  PDF in `site/static/flyers/`. It needs the repository's `node_modules` and a
  Playwright Chromium.

The editable source is the flyer template system in the `project_home`
repository: `italianschoolsd/flyers/adult_languages_template.html` with the
config `italianschoolsd/flyers/configs/adult-languages-january-2027.json`. The
flags are from flag-icons 7.2.3 (MIT License), and the QR code encodes
`https://www.italianschoolsd.com/adults/`.

## Rebuild

Change the config, render it with `italianschoolsd/flyers/render_flyer.mjs`,
copy the output HTML here as `flyer.html`, run `./build.sh`, inspect the PNG at
full size and at 360 pixels wide, decode the QR code, and commit the
regenerated PNG and PDF. Keep the schedule consistent with
`site/data/adult_january_may_2027.json` and the German and Spanish class pages.
