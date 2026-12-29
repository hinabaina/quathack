import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedUrl } from '../src/lib/embed.js';

const ID = 'dQw4w9WgXcQ';

test('YouTube links of every submitted shape become a privacy-enhanced embed', () => {
  const embed = 'https://www.youtube-nocookie.com/embed/' + ID;
  assert.equal(embedUrl('https://youtu.be/' + ID), embed);
  assert.equal(embedUrl('https://youtu.be/' + ID + '?si=abc123'), embed);
  assert.equal(embedUrl(' https://www.youtube.com/watch?v=' + ID + '&list=x '), embed);
  assert.equal(embedUrl('https://m.youtube.com/shorts/' + ID), embed);
  assert.equal(embedUrl('https://youtube.com/live/' + ID + '?feature=share'), embed);
  assert.equal(embedUrl('https://youtu.be/' + ID + '?t=42'), embed + '?start=42');
});

test('Google Drive files open in the Drive preview', () => {
  const file = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const preview = 'https://drive.google.com/file/d/' + file + '/preview';
  assert.equal(embedUrl('https://drive.google.com/file/d/' + file + '/view?usp=sharing'), preview);
  assert.equal(embedUrl('https://drive.google.com/file/d/' + file + '/view'), preview);
  assert.equal(embedUrl('https://drive.google.com/open?id=' + file), preview);
});

test('other links, broken ids and non-https addresses are not embedded', () => {
  for (const address of [
    'https://github.com/team/repo/blob/main/docs/report.pdf',
    'https://raw.githubusercontent.com/team/repo/main/docs/report.pdf',
    'https://team.vercel.app/presentation.pdf',
    'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp',
    'https://evil.example/drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view',
    'https://youtube.com.evil.example/watch?v=' + ID,
    'https://youtu.be/short',
    'https://www.youtube.com/watch?v=' + ID + '"><script>',
    'http://youtu.be/' + ID,
    'javascript:alert(1)',
    '',
    null,
  ]) assert.equal(embedUrl(address), null, String(address));
});
