import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProject } from '../src/lib/project.js';
import { mediaRefs, mediaHealth } from '../src/lib/media-health.js';

const source = `# Health

\`\`\`fvs
{ "fvs": 1, "audio": [{ "src": "audio/score.mp3" }, { "src": "https://cdn.example.test/remote.wav" }], "assets": ["fonts/ui.woff2", "data:image/png;base64,abc"] }
\`\`\`

\`\`\`html stage
<img src="media/stage.png"><link href="https://cdn.example.test/ui.css">
\`\`\`

## clip · 素材

\`\`\`fvs
{ "length": 2 }
\`\`\`

\`\`\`html
<video src="./media/clip.mp4" poster="media/poster.jpg"><source src="media/clip.mp4"></video><img src="media/stage.png">
\`\`\`

\`\`\`css
.x { background: url('media/poster.jpg') } .y { background: url(data:image/svg+xml,x) }
\`\`\`
`;

test('mediaRefs collects local HTML, CSS and audio references once', () => {
  const refs = mediaRefs(parseProject(source));
  assert.deepEqual(refs, ['media/stage.png', 'fonts/ui.woff2', 'media/clip.mp4', 'media/poster.jpg', 'audio/score.mp3']);
});

test('mediaHealth resolves project-relative files and reports missing references', () => {
  const project = parseProject(source);
  const result = mediaHealth(project, 'Videos/demo.fvs.md', [
    'Videos/fonts/ui.woff2', 'Videos/media/stage.png', 'Videos/media/clip.mp4', 'Videos/audio/score.mp3'
  ]);
  assert.deepEqual(result.available, ['media/stage.png', 'fonts/ui.woff2', 'media/clip.mp4', 'audio/score.mp3']);
  assert.deepEqual(result.missing, ['media/poster.jpg']);
  assert.equal(result.unknown, false);
});

test('mediaHealth keeps export usable when the host cannot list files', () => {
  const result = mediaHealth(parseProject(source), 'Videos/demo.fvs.md', undefined);
  assert.equal(result.unknown, true);
  assert.deepEqual(result.missing, []);
});

