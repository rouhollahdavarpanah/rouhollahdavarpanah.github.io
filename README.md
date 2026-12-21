# rouhollahdavarpanah.github.io

Personal academic website. Plain HTML, CSS and JavaScript. No build step.

## How to update the content

Everything you normally change lives in **one file**: `data/content.js`.

| I want to...                    | Edit in `data/content.js`                         |
|---------------------------------|---------------------------------------------------|
| Add a paper                     | add an entry at the top of `publications`         |
| Update citation numbers         | `metrics` and the `c` value of each publication   |
| Add a job or degree             | `work` or `education`                             |
| Add a project                   | `projects`                                        |
| Add a news item                 | `updates` (the section appears once it has items) |
| Add a talk or a course          | `talks` or `teaching` (same, appear when filled)  |
| Change links or email           | `links` and `contact`                             |

Profile photo: put it at `assets/images/profile.jpg` (portrait, about 800 x 1000 px).

## Files

- `index.html` page structure and the text of the 3D intro
- `data/content.js` all content
- `assets/css/site.css` styles (colours are variables at the top)
- `assets/js/site.js` renders the content, filters, search, BibTeX, theme switch
- `assets/js/basin.js` the 3D river basin
- `assets/vendor/three.min.js` Three.js r160, stored locally

When you change a CSS or JS file, also change the `?v=` date next to its name in `index.html`, so visitors get the new file instead of an old copy from their browser cache.
