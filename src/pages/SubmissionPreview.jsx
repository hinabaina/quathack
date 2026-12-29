import { useState } from 'react';
import { FileText, PlayCircle } from 'lucide-react';
import { judgeText } from '../i18n/judge';
import { embedUrl } from '../lib/embed';

// Video and presentation of a submission shown inside the page, for the jury and the organizers.
// A frame is created only after a click, so a list of many teams loads no third-party pages.
export function SubmissionPreview({ submission, language }) {
  const jt = judgeText[language] || judgeText.ru;
  const [open, setOpen] = useState(null);
  const items = [
    ['video', embedUrl(submission?.video_url), PlayCircle],
    ['pdf', embedUrl(submission?.pdf_url), FileText],
  ].filter(([, src]) => src);
  if (!items.length) return null;
  const shown = items.find(([kind]) => kind === open);

  return (
    <div className="qt-sub-preview">
      <div className="qt-sub-preview-buttons">
        {items.map(([kind, , Icon]) => (
          <button
            key={kind}
            type="button"
            className="qt-btn-secondary"
            aria-expanded={open === kind}
            onClick={() => setOpen(open === kind ? null : kind)}
          >
            <Icon size={15} aria-hidden="true" /> {open === kind ? jt.view.hide : jt.view[kind]}
          </button>
        ))}
      </div>
      {shown && (
        <iframe
          key={shown[1]}
          className={`qt-sub-preview-frame is-${shown[0]}`}
          src={shown[1]}
          title={jt.links[shown[0]]}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
        />
      )}
    </div>
  );
}
