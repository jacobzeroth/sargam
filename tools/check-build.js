// Extract the inline <script> from the built HTML and syntax-check it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const htmlPath = process.argv[2] || path.join(__dirname, '..', '..', 'sargam.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const startTag = '<script>';
const s = html.indexOf(startTag);
const e = html.lastIndexOf('</script>');
if (s < 0 || e < 0) { console.error('No inline script found'); process.exit(1); }
const script = html.slice(s + startTag.length, e);
const out = path.join(os.tmpdir(), 'opencode', 'sargam-extracted.js');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, script, 'utf8');
console.log('Extracted script chars:', script.length, '→', out);

// Count </script> occurrences inside the script (should be zero)
const bad = (script.match(/<\/script>/gi) || []).length;
console.log('Inner </script> tokens:', bad);

try {
  execFileSync(process.execPath, ['--check', out], { stdio: 'pipe' });
  console.log('SYNTAX OK');
} catch (err) {
  console.error('SYNTAX ERROR');
  console.error(String(err.stderr || err.message).slice(0, 3000));
  process.exit(2);
}

// Sanity checks on key globals in the script text
for (const needle of ['global.SargamApp.boot = boot', 'global.SargamApp.toast = toast', "app/08-boot.js", '.tab-panel.is-active', '.track-remove']) {
  console.log((html.includes(needle) ? '✓' : '✗'), needle);
}
