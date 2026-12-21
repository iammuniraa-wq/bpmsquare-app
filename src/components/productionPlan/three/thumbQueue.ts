// A list of 1,000 items must not draw 1,000 pictures at once. Thumbnails are drawn only when they scroll into view, a few per animation frame, newest request first
// (what the person is looking at now), and a request that scrolled away again is dropped before it costs anything.

const BATCH = 4;
type Job = { run: () => void; live: boolean };
const stack: Job[] = [];
let raf = 0;

function pump() {
  raf = 0;
  let n = 0;
  while (n < BATCH && stack.length) {
    const j = stack.pop() as Job;
    if (!j.live) continue;
    j.run(); n++;
  }
  if (stack.length) raf = requestAnimationFrame(pump);
}

/** Queues a drawing. The returned function cancels it. */
export function enqueue(run: () => void): () => void {
  const j: Job = { run, live: true };
  stack.push(j);
  if (!raf) raf = requestAnimationFrame(pump);
  return () => { j.live = false; };
}

const watchers = new WeakMap<Element, (visible: boolean) => void>();
let io: IntersectionObserver | null = null;

/** One IntersectionObserver for every thumbnail on the page. Without one (old browser, tests) the element counts as visible. */
export function watch(el: Element, cb: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") { cb(true); return () => {}; }
  io ??= new IntersectionObserver((entries) => { for (const e of entries) watchers.get(e.target)?.(e.isIntersecting); }, { rootMargin: "160px" });
  watchers.set(el, cb);
  io.observe(el);
  return () => { io?.unobserve(el); watchers.delete(el); };
}
