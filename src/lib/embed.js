// Turns a submitted video or presentation link into an address that can be shown inside the site.
// Only YouTube and Google Drive are embedded: both are made for it and cover almost every submission.
// Other links (GitHub, own sites) stay plain links: GitHub refuses to be framed, and an unknown page
// inside the site could pass itself off as part of it.

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/;

function parse(address) {
  try {
    const url = new URL(String(address || '').trim());
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function youtubeId(url) {
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

function driveId(url) {
  if (url.hostname.toLowerCase() !== 'drive.google.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const id = parts[0] === 'file' && parts[1] === 'd' ? parts[2]
    : parts[0] === 'open' ? url.searchParams.get('id')
      : null;
  return id && DRIVE_ID.test(id) ? id : null;
}

/** Address for an iframe, or null when the link is not one that can be embedded. */
export function embedUrl(address) {
  const url = parse(address);
  if (!url) return null;
  const video = youtubeId(url);
  if (video) {
    const start = Number.parseInt(url.searchParams.get('t') || '', 10);
    return 'https://www.youtube-nocookie.com/embed/' + video + (start > 0 ? '?start=' + start : '');
  }
  const file = driveId(url);
  return file ? 'https://drive.google.com/file/d/' + file + '/preview' : null;
}
