# Design

The page is a working CubbyDB, drawn in the cells of its own logo. Tokens are at the top of `app/globals.css`, for light and dark. The theme follows the device until the visitor presses the button in the header (`lib/theme.ts`); colours are `light-dark()` pairs, so a new token needs both.

- **Cobalt** is what you can use, and the tray that things to try stand in. **Amber** is what just changed, or the one lit cell in a picture. Never use it for buttons or emphasis.
- **Cells** are the only ornament: `components/Cells.tsx` draws the pictures written in `lib/cells.ts` (`#` cell, `+` pale, `*` lit), and `components/Field.tsx` draws the ones behind the hero, faint where the text is.
- **Frame:** sections use `components/Band.tsx`. One centred column with a line on each side, and a line across the page where a part begins.
- **Type:** Funnel Display at weight 400 for headings, Funnel Sans for text, Geist Mono for code only. Headings have one colour and no label above them.
- **Docs:** every section is a row with what it says on the left and what you run on the right, 1400px wide. Tables, pictures and notes take the whole row. `lib/docs.ts` builds the rows from the Markdown in `content/`: a code fence can name its file, as in ` ```js app.mjs `. The list on the left holds the search, which opens with `/` as in Studio, and the sections of the open page.
- **Footer:** the brand and grouped links on the page colour. It takes the page names from `lib/docs.ts`.
- **Icons:** Heroicons outline. It has no company logos, so those come from Font Awesome through `react-icons/fa6`, with the name beside them, or as a label in Studio. In Studio every action has an icon and its name; only the most common ones are an icon alone, with a tooltip.
- **Shape:** round pills for navigation and actions, 10 to 28px corners for everything else, a pale halo instead of heavy shadows.
- **Motion:** it shows what changed or answers what you do. A changed value lights up and settles, and the value it replaced moves over to the earlier ones. A call sends one wave through the cells behind the hero, which drift only while the pointer moves over them and then rest. Pictures build from their cells as they scroll into view. Nothing loops by itself except the Studio recording, which has a pause button. With reduced motion, only colours change.
- **Studio** (`../studio/src/styles.css`) is the same console at full size: white panes in the cobalt tray, and the same tokens. Every key has its own cell in the sidebar, which lights up when the entry changes. Amber marks the exact field and line that changed. It imports its pictures from `lib/cells.ts`.
- The home page console follows the library's rules. `tests/unit/website.test.ts` checks that.
