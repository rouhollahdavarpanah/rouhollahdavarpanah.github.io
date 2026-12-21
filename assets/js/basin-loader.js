/* Lightweight bootstrapper for the 3D river basin intro.
   1. Wires chapter dots and cached-offset scroll tracking immediately (works with or without WebGL).
   2. Lazy-loads the Three.js diorama after first paint so hero text renders with zero blocking. */
const story = document.getElementById('story');
const canvas = document.getElementById('scene');
const tagBox = document.getElementById('tags');
const dotsBox = document.getElementById('dots');
const chapters = [...document.querySelectorAll('#story .ch')];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

dotsBox.innerHTML = chapters
  .map((c, i) => `<button type="button" data-i="${i}" aria-current="${i === 0}"><span>${c.dataset.l}</span><i></i></button>`)
  .join('');
const dots = [...dotsBox.children];

let storyTop = 0;
let viewH = Math.max(1, innerHeight);
let chapter = 0;

function measure() {
  storyTop = story.offsetTop;
  viewH = Math.max(1, innerHeight);
}
measure();
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(story);
addEventListener('resize', measure, { passive: true });

function setChapter(i) {
  if (i === chapter) return;
  chapter = i;
  dots.forEach((d, j) => d.setAttribute('aria-current', j === i));
}

function progress() {
  return Math.min(chapters.length - 1, Math.max(0, (scrollY - storyTop) / viewH));
}

dotsBox.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  scrollTo({ top: storyTop + Number(b.dataset.i) * viewH, behavior: reduce ? 'auto' : 'smooth' });
});

// Immediate fallback scroll listener until (or if) WebGL takes over
let onScrollFallback = () => setChapter(Math.round(progress()));
addEventListener('scroll', onScrollFallback, { passive: true });
onScrollFallback();

function hasWebGL() {
  try {
    const test = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && (test.getContext('webgl2') || test.getContext('webgl')));
  } catch {
    return false;
  }
}

if (canvas && hasWebGL()) {
  // Yield until after first paint so text, CSS and controls stay instant
  requestAnimationFrame(() => {
    setTimeout(async () => {
      try {
        const mod = await import('./basin.js?v=20261224');
        removeEventListener('scroll', onScrollFallback);
        await mod.initBasin({ canvas, story, tagBox, progress, setChapter, reduce, getStoryMetrics: () => ({ storyTop, viewH }) });
      } catch (err) {
        console.error('3D basin failed to initialize:', err);
      }
    }, 0);
  });
}
