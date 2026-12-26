import { ExternalLink } from 'lucide-react';

const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly/i;

/** Instagram and similar apps open links in their own browser, where sign-in and downloads are unreliable. */
export function InAppBrowserNote({ text }) {
  if (typeof navigator === 'undefined' || !IN_APP.test(navigator.userAgent)) return null;
  return (
    <div className="qt-alert qt-alert-info" role="note" style={{ marginBottom: 16 }}>
      <ExternalLink size={18} aria-hidden="true" />
      <span><strong>{text.title}</strong> {text.desc}</span>
    </div>
  );
}
