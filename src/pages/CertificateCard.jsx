import { useEffect, useState } from 'react';
import { AlertCircle, Award, Download, RefreshCw } from 'lucide-react';
import { certificateText } from '../i18n/certificate';
import { certificateUrl, myCertificate } from '../lib/certificate';

/** The viewer's own certificate. Renders nothing for people without one. */
export default function CertificateCard({ teamId, language, retryLabel }) {
  const ct = certificateText[language] || certificateText.ru;
  const [state, setState] = useState({ teamId: null, data: null, error: false });
  const [tick, setTick] = useState(0);
  const [step, setStep] = useState(''); // '' | 'busy' | 'failed'
  const [url, setUrl] = useState('');

  useEffect(() => {
    let active = true;
    myCertificate().then(({ data, error }) => {
      if (active) setState({ teamId, data, error: Boolean(error) });
    });
    return () => {
      active = false;
    };
  }, [teamId, tick]);

  if (state.teamId !== teamId) return null;
  if (state.error) {
    return (
      <div className="qt-alert qt-alert-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <div className="qt-alert-row">
          <span>{ct.error}</span>
          <button type="button" className="qt-btn-ghost-sm" onClick={() => setTick((n) => n + 1)}>
            <RefreshCw size={14} aria-hidden="true" />
            {retryLabel}
          </button>
        </div>
      </div>
    );
  }
  const certificate = state.data;
  if (!certificate) return null;

  const download = async () => {
    setStep('busy');
    setUrl('');
    const link = await certificateUrl();
    setStep(link ? '' : 'failed');
    if (!link) return;
    setUrl(link);
    // The server answers with an attachment, so the page stays open.
    window.location.assign(link);
  };

  return (
    <article className="qt-elevated-card qt-certificate" aria-labelledby="certificate-title">
      <h2 className="qt-portal-h2" id="certificate-title">
        <Award size={19} aria-hidden="true" />
        {ct[certificate.kind]}
      </h2>
      <p>
        <span className="qt-small-muted">{ct.nameLabel}</span>
        <strong className="qt-certificate-name">{certificate.name}</strong>
      </p>
      <div className="qt-form-actions">
        <button type="button" className="qt-regbtn qt-regbtn-sm" disabled={step === 'busy'} onClick={download}>
          <Download size={16} aria-hidden="true" />
          {step === 'busy' ? ct.preparing : ct.download}
        </button>
      </div>
      <div role="status">
        {url && <p>{ct.ready} <a href={url} className="qt-inline-link">{ct.open}</a>.</p>}
      </div>
      {step === 'failed' && (
        <p className="qt-portal-field-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{ct.failed}</span>
        </p>
      )}
      <p className="qt-small-muted">{ct.hint}</p>
    </article>
  );
}
