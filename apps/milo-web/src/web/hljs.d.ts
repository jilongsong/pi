// highlight.js ships ambient declarations for its subpath modules inside
// `types/index.d.ts`, which TypeScript only loads when the package itself is
// referenced. This app imports `highlight.js/lib/core` and individual language
// modules (the full bundle is a megabyte), so pull in that type root once here.
/// <reference types="highlight.js" />
